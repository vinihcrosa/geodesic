import {
  DataTexture,
  FloatType,
  MeshBasicNodeMaterial,
  NearestFilter,
  NodeMaterial,
  QuadMesh,
  RGBAFormat,
  RenderTarget,
  Vector2,
  type WebGPURenderer,
} from 'three/webgpu';
import { int, ivec2, screenCoordinate, textureLoad, uniform, vec3, vec4 } from 'three/tsl';
import { createRandom } from '../random';
import { FieldNodes } from '../render/gravity/field';
import { DeformationNodes } from '../render/gravity/grid';
import { FieldLines } from '../render/gravity/lines';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { CoreMemory, loadCore } from '../sim/core';
import coreUrl from '../sim/generated/geodesic.wasm?url';
import type { Triple } from '../sim/messages';
import { buildSystem } from '../sim/runner';
import { describeSystem } from '../sim/systems';
import { BODY_TYPES, createBody } from '../universe/body-types';
import { Deformation } from '../universe/deformation';
import { GravityField } from '../universe/gravity';
import { matterOf } from '../universe/matter';
import { NOBODY } from '../universe/roster';
import type { ScaleMode } from '../universe/scale';
import { fall } from '../universe/line-check';
import { World } from '../universe/world';

/** Places of each measurement. WebGPU reads rows of images whose size is a multiple of this. */
const POINTS = 1024;
/** Lines around each body in their check. */
const ROWS = 16;

export interface FieldCheck {
  readonly name: string;
  readonly places: number;
  /** False when it measures what the enlarged scale changes, and not an error of the calculation. */
  readonly exact: boolean;
  /** Relative differences of the attraction, as a vector, and of the potential. */
  readonly attraction: number;
  readonly potential: number;
}

/** Calculates the field at many places on the graphics card, and reads the numbers. */
class FieldReader {
  private readonly input = new DataTexture(
    new Float32Array(4 * POINTS),
    POINTS,
    1,
    RGBAFormat,
    FloatType,
  );
  private readonly output = new RenderTarget(POINTS, 1, {
    type: FloatType,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthBuffer: false,
  });
  private readonly material = new NodeMaterial();
  private readonly mover = new NodeMaterial();
  private readonly quad: QuadMesh;
  private readonly nodes: FieldNodes;
  private readonly wells: DeformationNodes;
  private readonly renderer: WebGPURenderer;

  constructor(renderer: WebGPURenderer, room: number) {
    this.renderer = renderer;
    this.nodes = new FieldNodes(room);
    const point = textureLoad(this.input, ivec2(int(screenCoordinate.x), 0)).xyz;
    this.material.fragmentNode = vec4(this.nodes.sample(point));
    this.wells = new DeformationNodes(room);
    this.mover.fragmentNode = vec4(this.wells.move(point), 1);
    this.quad = new QuadMesh(this.material);
  }

  /** Attraction and potential at some places. */
  read(field: GravityField, camera: Triple, points: readonly Triple[]) {
    this.nodes.update(field, camera);
    return this.run(this.material, camera, points);
  }

  /** Where the grid takes some points, relative to the camera. */
  move(deformation: Deformation, camera: Triple, points: readonly Triple[]) {
    this.wells.update(deformation, camera);
    return this.run(this.mover, camera, points);
  }

  private async run(material: NodeMaterial, camera: Triple, points: readonly Triple[]) {
    const { renderer, input, output } = this;
    const { data } = input.image;
    if (!data) throw new Error('The places have no memory');
    points.forEach((point, i) => {
      data.set(
        point.map((v, k) => v - (camera[k] ?? 0)),
        4 * i,
      );
    });
    input.needsUpdate = true;
    this.quad.material = material;
    renderer.setRenderTarget(output);
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
    return await renderer.readRenderTargetPixelsAsync(output, 0, 0, POINTS, 1);
  }

  dispose(): void {
    this.input.dispose();
    this.output.dispose();
    this.material.dispose();
    this.mover.dispose();
  }
}

/** The field of the C core for the bodies of the page, at some real places. */
async function createReference() {
  const core = await loadCore(coreUrl);
  const memory = new CoreMemory(core);
  return (world: World, points: readonly Triple[]): Float64Array => {
    const slots = [...world.roster.massiveSlots];
    const bodies = slots.map((slot) => ({
      position: world.positions.slice(3 * slot, 3 * slot + 3) as unknown as Triple,
      velocity: [0, 0, 0] as const,
      mass: world.bodies[slot]?.mass ?? 0,
      radius: world.scale.real[slot] ?? 0,
    }));
    const matter = slots.map((slot) => matterOf(world.bodies[slot] ?? NOBODY));
    const system = describeSystem(bodies, undefined, undefined, matter);
    const simulation = buildSystem(core, memory, system);
    const result = new Float64Array(4 * points.length);
    memory.withBytes(7 * 8 * points.length, (address) => {
      memory.write(address, points.flat());
      const values = address + 3 * 8 * points.length;
      if (core.geo_calculate_field(simulation, points.length, address, values) !== 0) {
        throw new Error('The core did not accept the places');
      }
      memory.copyDoubles(values, 4 * points.length, result, 0);
    });
    core.geo_destroy(simulation);
    return result;
  };
}

/** What was found about the lines of the field that the graphics card traced. */
export interface LineCheck {
  readonly lines: number;
  /** Lines whose attraction, followed from their far end, does not arrive at their own body. */
  readonly lost: number;
  /** Lines with a point inside of any body. */
  readonly inside: number;
  /** Farthest start from the surface, as a part of the radius. */
  readonly start: number;
}

/** Traces lines around every body on the graphics card, and follows them back with the page. */
async function checkLines(renderer: WebGPURenderer, field: GravityField, world: World) {
  const nodes = new FieldNodes(field.room);
  const one = uniform(1);
  const lines = new FieldLines(
    ROWS,
    nodes,
    { size: uniform(new Vector2(1, 1)), ratio: one, near: one },
    null,
  );
  const result = { lines: 0, lost: 0, inside: 0, start: 0 };
  try {
    for (let i = 0; i < field.count; i += 1) {
      const center = [...field.places.subarray(4 * i, 4 * i + 3)] as unknown as Triple;
      const radius = field.radii[i] ?? 0;
      nodes.update(field, center);
      const source = {
        id: i,
        lines: ROWS,
        center: [0, 0, 0],
        radius,
        reach: 34,
        opacity: 1,
      } as const;
      lines.update(renderer, [source], 1, 0);
      for (const points of (await lines.read(renderer)).get(i) ?? []) {
        if ((points[3] ?? 0) <= 0) continue;
        const at = (k: number): Triple => [
          center[0] + (points[4 * k] ?? 0),
          center[1] + (points[4 * k + 1] ?? 0),
          center[2] + (points[4 * k + 2] ?? 0),
        ];
        const inside = (point: Triple) =>
          Array.from({ length: field.count }).some(
            (_, j) =>
              Math.hypot(...point.map((v, k) => v - (field.places[4 * j + k] ?? 0))) <
              0.999 * (field.radii[j] ?? 0),
          );
        const count = points.length / 4;
        result.lines += 1;
        result.start = Math.max(result.start, Math.hypot(...points.subarray(0, 3)) / radius - 1);
        if (Array.from({ length: count }, (_, k) => at(k)).some(inside)) result.inside += 1;
        if (fall(field, at(count - 1)) !== field.slots[i]) result.lost += 1;
        await new Promise((resolve) => setTimeout(resolve));
      }
    }
  } finally {
    lines.dispose();
    world.advance(0);
  }
  return result;
}

/** The largest differences between two lists of attraction and potential. */
function compare(name: string, found: ArrayLike<number>, expected: ArrayLike<number>): FieldCheck {
  let [attraction, potential] = [0, 0];
  const places = expected.length / 4;
  for (let i = 0; i < places; i += 1) {
    const value = (list: ArrayLike<number>, k: number) => list[4 * i + k] ?? NaN;
    const size = Math.hypot(value(expected, 0), value(expected, 1), value(expected, 2));
    const error = Math.hypot(...[0, 1, 2].map((k) => value(found, k) - value(expected, k))) / size;
    // A value that is not a number must fail too.
    attraction = error <= attraction ? attraction : error;
    const depth = Math.abs(value(found, 3) / value(expected, 3) - 1);
    potential = depth <= potential ? potential : depth;
  }
  return { name, places, exact: true, attraction, potential };
}

/**
 * Compares the field that the graphics card calculates with the one of the C core, around every body
 * and in the whole system, in both scales, and after bodies appear, move and disappear.
 */
async function create({ renderer }: SceneContext): Promise<SceneInstance> {
  const onProblem = (message: string) => console.error(message);
  const world = await World.start({ speed: 1, mode: 'real', asteroids: 0, onProblem });
  const field = new GravityField(world);
  const reader = new FieldReader(renderer, field.room);
  const reference = await createReference();
  const random = createRandom(5);

  const placeOf = (slot: number): Triple => [
    world.places[3 * slot] ?? 0,
    world.places[3 * slot + 1] ?? 0,
    world.places[3 * slot + 2] ?? 0,
  ];
  /** Places around a point, with distances between two limits, as many near as far. */
  const scatter = (center: Triple, near: number, far: number): readonly Triple[] =>
    Array.from({ length: POINTS }, () => {
      const distance = near * (far / near) ** random();
      const height = 2 * random() - 1;
      const angle = 2 * Math.PI * random();
      const flat = Math.sqrt(1 - height ** 2);
      return [
        center[0] + distance * flat * Math.cos(angle),
        center[1] + distance * flat * Math.sin(angle),
        center[2] + distance * height,
      ];
    });
  const worst = (name: string, checks: readonly FieldCheck[], exact: boolean): FieldCheck => ({
    name,
    exact,
    places: checks.reduce((sum, { places }) => sum + places, 0),
    attraction: Math.max(...checks.map(({ attraction }) => attraction)),
    potential: Math.max(...checks.map(({ potential }) => potential)),
  });

  /** Every body from its surface to `far` visible radii, seen from next to it. */
  const aroundBodies = async (name: string, far: number, against: 'core' | 'page') => {
    const checks: FieldCheck[] = [];
    for (const slot of world.roster.massiveSlots) {
      const center = placeOf(slot);
      const radius = world.radii[slot] ?? 0;
      const points = scatter(center, 1.02 * radius, far * radius);
      const found = await reader.read(field, center, points);
      const expected =
        against === 'page'
          ? points.flatMap((point) => field.sample(...point))
          : reference(
              world,
              points.map((point) => field.realPlace(point)),
            );
      checks.push(compare('', found, expected));
    }
    return worst(name, checks, world.scale.mode === 'real' || against === 'page');
  };
  const inSystem = async (name: string) => {
    const sun = placeOf(world.heart);
    const points = scatter(sun, 0.05, 60);
    return compare(name, await reader.read(field, sun, points), reference(world, points));
  };

  /**
   * Compares the points that the graphics card moves for the grid with the ones of the page. The result
   * is the largest distance between both, as a part of the distance to the body.
   */
  const checkGrid = async (): Promise<number> => {
    const deformation = new Deformation();
    let most = 0;
    for (const slot of world.roster.massiveSlots) {
      const center = placeOf(slot);
      const radius = world.radii[slot] ?? 0;
      // After this time every well has its complete size.
      deformation.update(field, (i) => i, { depth: 1, view: 12 * radius, seconds: 1e6 });
      const origin = deformation.undo(center);
      const points = scatter(origin, radius, 60 * radius);
      const found = await reader.move(deformation, center, points);
      points.forEach((point, i) => {
        const expected = deformation.move(point);
        const apart = Math.hypot(...expected.map((v, k) => v - (center[k] ?? 0)));
        const error = Math.hypot(
          ...expected.map((v, k) => (found[4 * i + k] ?? NaN) + (center[k] ?? 0) - v),
        );
        most = error / apart <= most ? most : error / apart;
      });
    }
    return most;
  };

  const run = async (): Promise<{
    checks: readonly FieldCheck[];
    lines: LineCheck;
    grid: number;
  }> => {
    const checks: FieldCheck[] = [];
    const show = (mode: ScaleMode) => {
      world.setMode(mode);
      world.advance(0);
      field.update();
    };
    /** Lets the simulation continue, as the frames of the page do. */
    const settle = async <T>(change: Promise<T>): Promise<T> => {
      const progress = { done: false };
      const end = () => (progress.done = true);
      change.then(end, end);
      while (!progress.done) {
        world.advance(1 / 60);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      world.advance(1 / 60);
      field.update();
      return change;
    };
    while (!world.state) {
      world.advance(1 / 60);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    show('real');
    checks.push(await aroundBodies('Real scale, 1 to 1,000 radii from each body', 1000, 'core'));
    checks.push(await inSystem('Real scale, the whole system'));
    show('cinematic');
    checks.push(await aroundBodies('Cinematic, against the real place, 1 to 3 radii', 3, 'core'));
    checks.push(await aroundBodies('The same, 1 to 100 radii', 100, 'core'));
    checks.push(await aroundBodies('Cinematic, 1 to 100 radii, against the page', 100, 'page'));
    const lines = await checkLines(renderer, field, world);
    const grid = await checkGrid();
    show('real');
    const type = BODY_TYPES.find(({ kind }) => kind === 'star');
    if (!type) throw new Error('There is no type of star');
    const star = createBody(type, world.createId(), new Set());
    const slot = await settle(world.add({ ...star, position: [3, 2, 1], velocity: [0, 0, 0] }));
    checks.push(await inSystem('After a star is added'));
    await settle(world.edit(slot, { position: [-4, 1, 2] }));
    checks.push(await inSystem('After it is moved'));
    await settle(world.remove(slot));
    checks.push(await inSystem('After it is removed'));
    const hole = BODY_TYPES.find(({ kind }) => kind === 'black-hole');
    if (!hole) throw new Error('There is no type of black hole');
    const dark = createBody(hole, world.createId(), new Set());
    await settle(world.add({ ...dark, position: [9, 9, 9], velocity: [0, 0, 0] }));
    checks.push(await aroundBodies('With a black hole, 1 to 1,000 radii', 1000, 'core'));
    return { checks, lines, grid };
  };

  const overlay = document.createElement('div');
  overlay.className = 'notice';
  overlay.textContent = 'Comparing the field of the graphics card with the physics…';
  // The page needs something to draw meanwhile.
  const background = new QuadMesh(new MeshBasicNodeMaterial());
  (background.material as MeshBasicNodeMaterial).colorNode = vec3(0.004, 0.005, 0.009);
  let busy = true;
  run()
    .then(({ checks, lines, grid }) => {
      const table = document.createElement('table');
      table.innerHTML =
        '<tr><th>Largest relative difference</th><th>Attraction</th><th>Potential</th></tr>';
      for (const { name, attraction, potential } of checks) {
        const row = table.insertRow();
        row.insertCell().textContent = name;
        row.insertCell().textContent = `${(100 * attraction).toFixed(4)}%`;
        row.insertCell().textContent = `${(100 * potential).toFixed(4)}%`;
      }
      const row = table.insertRow();
      row.insertCell().textContent = 'Lines that end at their own body';
      row.insertCell().textContent = `${lines.lines - lines.lost} of ${lines.lines}`;
      const moved = table.insertRow();
      moved.insertCell().textContent = 'Points of the grid, against the page';
      moved.insertCell().textContent = `${(100 * grid).toFixed(4)}%`;
      overlay.replaceChildren(table);
      overlay.dataset['grid'] = String(grid);
      overlay.dataset['lines'] = JSON.stringify(lines);
      overlay.dataset['checks'] = JSON.stringify(checks);
    })
    .catch((error: unknown) => {
      overlay.textContent = `The comparison failed: ${String(error)}`;
      overlay.dataset['checks'] = '[]';
    })
    .finally(() => (busy = false));

  return {
    bodyCount: world.bodies.filter(({ id }) => id !== '').length,
    overlay,
    resize: () => undefined,
    render() {
      if (!busy) background.render(renderer);
    },
    dispose() {
      reader.dispose();
      (background.material as MeshBasicNodeMaterial).dispose();
      world.dispose();
    },
  };
}

export const fieldScene: SceneDefinition = { id: 'field', create };
