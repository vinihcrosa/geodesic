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

const HOLE_MASS = 4.3e6;
const LIGHT_SPEED = 173.1446326846693;
const HORIZON = (2 * G * HOLE_MASS) / LIGHT_SPEED ** 2;

/** Speed of a circular orbit around the hole, and the time it takes. */
function holeOrbit(radius) {
  const u = HORIZON / radius;
  const speed = (Math.sqrt((G * HOLE_MASS) / radius) * (1 - u)) / Math.sqrt(1 - 1.5 * u);
  return { speed, period: (2 * Math.PI * radius) / speed };
}

/** Circular orbits between 3.5 and 60 radii of the horizon, around a hole of 4.3 million Suns. */
function createHole(core, small) {
  const simulation = core.geo_create();
  const address = core.geo_allocate(small * BODY * 8);
  const memory = new Float64Array(core.memory.buffer, address, small * BODY);
  memory.set([0, 0, 0, 0, 0, 0, HOLE_MASS, 0]);
  const hole = core.geo_add_many(simulation, MASSIVE, 1, address);
  const matter = core.geo_allocate(32);
  const view = new DataView(core.memory.buffer);
  for (let i = 0; i < 32; i += 1) view.setUint8(matter + i, 0);
  view.setInt32(matter + 24, 6, true); // GEO_BLACK_HOLE
  if (core.geo_set_matter(simulation, hole, 1, matter) !== 0) throw new Error('geo_set_matter');
  for (let i = 0; i < small; i += 1) {
    const radius = HORIZON * (3.5 + (56.5 * ((i * 7919) % small)) / small);
    const { speed } = holeOrbit(radius);
    const [c, s] = [Math.cos(i * 2.39996), Math.sin(i * 2.39996)];
    memory.set([radius * c, radius * s, 0, -speed * s, speed * c, 0, 0, 1e-7], i * BODY);
  }
  if (core.geo_add_many(simulation, SMALL, small, address) < 1) throw new Error('geo_add_many');
  return simulation;
}

const nearRows = [];
const last = holeOrbit(3 * HORIZON).period; // Of the innermost stable orbit.
for (const name of ['geodesic', 'geodesic-scalar']) {
  const core = await load(name);
  for (const [small, collisions] of [1000, 10_000].flatMap((n) => [
    [n, false],
    [n, true],
  ])) {
    const simulation = createHole(core, small);
    if (collisions) core.geo_set_collisions(simulation, 1);
    core.geo_advance(simulation, 5 * last, 0); // The first steps include compilation.
    const times = [];
    const turns = collisions ? 10 : 60;
    const end = core.geo_time(simulation) + turns * last;
    for (let status = 1; status !== 0;) {
      const begin = performance.now();
      status = core.geo_advance(simulation, end, 1);
      if (status < 0) throw new Error(`geo_advance returned ${status}`);
      times.push(performance.now() - begin);
    }
    const perTurn = times.reduce((sum, time) => sum + time, 0) / turns;
    times.sort((a, b) => a - b);
    nearRows.push({
      build: name,
      'bodies near a hole': small,
      collisions: collisions ? 'found' : 'ignored',
      'ms per turn at 3 radii': Number(perTurn.toFixed(2)),
      'one piece of work (ms)': Number(times[times.length >> 1].toFixed(2)),
      'longest one (ms)': Number(times.at(-1).toFixed(2)),
      'turns per second in 8 ms per frame': Number(((8 / perTurn) * 60).toFixed(1)),
    });
    core.geo_destroy(simulation);
  }
}
console.table(nearRows);
