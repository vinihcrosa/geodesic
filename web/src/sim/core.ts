/** Interface version this application was written for. Must match geodesic.h. */
const INTERFACE_VERSION = 3;

/** Functions exported by the C core. See core/include/geodesic/geodesic.h. */
export interface CoreExports {
  readonly memory: WebAssembly.Memory;
  readonly _initialize: () => void;
  readonly geo_interface_version: () => number;
  readonly geo_orbital_period: (semiMajorAxis: number, mass: number) => number;
  readonly geo_belt_create: (smallCount: number, seed: number) => number;
  readonly geo_belt_destroy: (belt: number) => void;
  readonly geo_belt_step: (belt: number, dt: number, steps: number) => number;
  readonly geo_belt_time: (belt: number) => number;
  readonly geo_belt_positions: (belt: number) => number;
}

/** Instantiates the physics core from its compiled bytes. */
export async function instantiateCore(bytes: BufferSource): Promise<CoreExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {
    // Views over the memory are always recreated after calls that may allocate.
    env: { emscripten_notify_memory_growth: () => undefined },
  });
  const core = instance.exports as unknown as CoreExports;
  core._initialize();
  const version = core.geo_interface_version();
  if (version !== INTERFACE_VERSION) {
    throw new Error(
      `The physics core has interface version ${version}, expected ${INTERFACE_VERSION}. ` +
        'Run "npm run core" to rebuild it.',
    );
  }
  return core;
}

/** Downloads and instantiates the physics core. */
export async function loadCore(url: string): Promise<CoreExports> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load the physics core (HTTP ${response.status})`);
  return instantiateCore(await response.arrayBuffer());
}
