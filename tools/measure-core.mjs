// Measures the physics core alone, compiled to WebAssembly, without a browser.
//
//   npm run core && node tools/measure-core.mjs
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const MASSIVE = 0;
const SMALL = 1;
const BODY = 8; // Numbers in a geo_body: position, velocity, mass and radius.
const G = 2.9591220828559115e-4;

async function load(name) {
  const path = join(import.meta.dirname, '../web/src/sim/generated', `${name}.wasm`);
  const { instance } = await WebAssembly.instantiate(await readFile(path), {
    env: { emscripten_notify_memory_growth: () => undefined },
  });
  instance.exports._initialize();
  return instance.exports;
}

/** Collisions between bodies of the original system, with the traits of the application. */
function detectCollisions(core, simulation, count) {
  const bytes = 24;
  const address = core.geo_allocate(count * bytes);
  const view = new DataView(core.memory.buffer);
  for (let i = 0; i < count; i += 1) {
    view.setFloat64(address + i * bytes, i < 10 ? 100 : 5000, true);
    view.setFloat64(address + i * bytes + 8, 1, true);
    view.setInt32(address + i * bytes + 16, 0, true);
    view.setInt32(address + i * bytes + 20, 1, true);
  }
  const status = core.geo_set_traits(simulation, 1, count, address);
  if (status !== 0) throw new Error(`geo_set_traits returned ${status}`);
  core.geo_release(address);
  core.geo_set_collisions(simulation, 1);
}

/** Circular orbits: ten massive bodies between 0.4 and 30 AU, and small ones in the belt. */
function createSimulation(core, small) {
  const simulation = core.geo_create();
  const add = (kind, bodies) => {
    const address = core.geo_allocate(bodies.length * 8);
    new Float64Array(core.memory.buffer, address, bodies.length).set(bodies);
    const id = core.geo_add_many(simulation, kind, bodies.length / BODY, address);
    if (id < 1) throw new Error(`geo_add_many returned ${id}`);
    core.geo_release(address);
  };
  const orbit = (radius, angle, mass) => {
    const speed = Math.sqrt(G / radius);
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return [radius * c, radius * s, 0, -speed * s, speed * c, 0, mass, 1e-7];
  };
  const planets = [0.387, 0.723, 1, 1.524, 5.203, 9.537, 19.19, 30.07, 2.77];
  const masses = [1.7e-7, 2.4e-6, 3e-6, 3.2e-7, 9.5e-4, 2.9e-4, 4.4e-5, 5.2e-5, 4.7e-10];
  add(
    MASSIVE,
    [
      [0, 0, 0, 0, 0, 0, 1, 0.00465],
      ...planets.map((radius, i) => orbit(radius, i * 2.4, masses[i])),
    ].flat(),
  );
  add(
    SMALL,
    Array.from({ length: small }, (_, i) =>
      orbit(2.1 + (1.2 * ((i * 7919) % small)) / small, i * 2.39996, 0),
    ).flat(),
  );
  return simulation;
}

const rows = [];
for (const name of ['geodesic', 'geodesic-scalar']) {
  const core = await load(name);
  for (const small of [10_000, 20_000]) {
    const simulation = createSimulation(core, small);
    const steps = 2000;
    const measure = () => {
      const start = core.geo_time(simulation);
      core.geo_advance(simulation, start + 200, 0); // The first steps include compilation.
      const begin = performance.now();
      const status = core.geo_advance(simulation, start + 200 + steps, 0);
      if (status !== 0) throw new Error(`geo_advance returned ${status}`);
      return (performance.now() - begin) / steps;
    };
    const time = measure();
    detectCollisions(core, simulation, small + 10);
    const detection = measure() - time;
    rows.push({
      build: name,
      'small bodies': small,
      'ms per step of 1 day': Number(time.toFixed(4)),
      'days in 8 ms': Math.floor(8 / time),
      'ms to detect collisions': Number(detection.toFixed(4)),
    });
    core.geo_destroy(simulation);
  }
}
console.table(rows);
