import {
  ACESFilmicToneMapping,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { Fn, cross, pass, positionLocal, uniform, varying, vec3 } from 'three/tsl';
import { numberParameter } from '../render/options';
import { bodyColor } from '../render/palette';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { loadMilkyWay, milkyWay } from '../render/sky';
import { Labels } from '../render/technical/labels';
import { Points, Spheres } from '../render/technical/markers';
import { Ribbons } from '../render/technical/ribbons';
import { SimulationClient } from '../sim/client';
import { SimulationClock } from '../sim/clock';
import { GRAVITY } from '../sim/core';
import {
  ConservationTracker,
  findParent,
  locateBody,
  readBody,
  type BodyKind,
} from '../sim/diagnostics';
import type { InspectorState } from '../sim/inspector';
import { interpolatePositions } from '../sim/interpolate';
import type { Triple } from '../sim/messages';
import { findAnomaly, findEllipse, pointOnEllipse } from '../sim/orbit';
import {
  SOLAR_SYSTEM_EPOCH,
  createBelt,
  describeSystem,
  planetsOnly,
  solarSystem,
  type KnownBody,
} from '../sim/systems';
import type { TimedState } from '../sim/timeline';
import { Trail } from '../sim/trail';
import { formatDistance } from '../ui/format';

type LinearColor = readonly [number, number, number];

/** Smallest radius of each kind of body on the page, in pixels. */
const MARKER_RADIUS = { star: 9, planet: 5, 'dwarf-planet': 3.5, moon: 3 } as const;
/** An orbit appears when its radius on the page is between these values, in pixels. */
const HIDDEN_ORBIT = 9;
const VISIBLE_ORBIT = 22;
/** Radius of an orbit from which the body also has a label. */
const LABELED_ORBIT = 34;
/** A click selects the closest body within this distance, in pixels. */
const CLICK_DISTANCE = 14;
/** Segments on each side of a body along its orbit. */
const ORBIT_SEGMENTS = 96;
const GRID_SEGMENTS = 128;
const GRID_COLOR: LinearColor = [0.16, 0.19, 0.25];
const KILOMETER = 1 / 149_597_870.7;
const STAR_BRIGHTNESS = 3.2;
const MILKY_WAY_BRIGHTNESS = 0.22;
const SMALL_COLOR: LinearColor = [0.62, 0.68, 0.8];
/** Seconds that the camera takes to travel to another body. */
const TRAVEL_TIME = 0.9;
/** Frames between two searches of the body that each one orbits. */
const PARENT_REFRESH = 30;

interface Definition {
  readonly id: string;
  readonly bodies: readonly KnownBody[];
  readonly smallBodies: number;
  /** Simulated days for each second. */
  readonly speed: number;
  /** Distance of the camera at the start, in AU. */
  readonly distance: number;
}

const AXES = [0, 1, 2] as const;

/**
 * What is needed to draw an orbit, relative to the parent. The ellipse comes from the position and
 * velocity of one state. The moment on screen can be a little earlier, at `shown`.
 */
interface OrbitState {
  readonly position: Triple;
  readonly velocity: Triple;
  readonly mu: number;
  readonly shown: Triple;
}

/** Points of a circle used by the grid. */
const CIRCLE = Array.from({ length: GRID_SEGMENTS + 1 }, (_, i) => {
  const angle = (i / GRID_SEGMENTS) * 2 * Math.PI;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

function smooth(low: number, high: number, value: number): number {
  const x = Math.min(Math.max((value - low) / (high - low), 0), 1);
  return x * x * (3 - 2 * x);
}

/** What the view remembers about a massive body, or about the selected small one. */
class Track {
  readonly trail = new Trail();
  /** Index of the body it orbits, or -1. */
  parent = -1;
  /** Place on the page in pixels, and distance to the camera in AU. */
  x = 0;
  y = 0;
  distance = 1;
  /** Radius on the page in pixels, at least the size of its marker. */
  size = 0;
  inFront = false;
  /** From 0, too close to its parent to be told apart, to 1. */
  visibility = 1;
  orbitSize = Infinity;
}

async function create(
  definition: Definition,
  { renderer, options, showProblem }: SceneContext,
): Promise<SceneInstance> {
  const { parameters } = options;
  const { bodies: known } = definition;
  const smallCount = Math.trunc(
    numberParameter(parameters, 'bodies', definition.smallBodies, 0, 200_000),
  );
  const milkyWayMap = await loadMilkyWay();
  const simulation = await SimulationClient.start({
    system: describeSystem(known, createBelt(smallCount, options.seed)),
    speed: numberParameter(parameters, 'speed', definition.speed, 1e-5, 1e5),
    simd: parameters.get('simd') !== '0',
    budget: numberParameter(parameters, 'budget', 8, 0.1, 1000),
  });
  simulation.onStop = (message) => showProblem(`The simulation stopped. ${message}.`);
  simulation.onError = (error) => showProblem(`The physics failed. ${error.message}.`);
  const { timeline } = simulation;
  const clock = new SimulationClock(simulation, SOLAR_SYSTEM_EPOCH);

  // ------------------------------------------------------------------ scene
  // The rendered camera stays at the origin. `user` is the camera of the person, relative to the
  // body in focus. Everything is subtracted in double precision before it reaches the GPU.
  const scene = new Scene();
  const eye = new PerspectiveCamera(40, 1, 0.01, 5000);
  const user = new PerspectiveCamera(40, 1, 0.01, 5000);
  user.up.set(0, 0, 1);
  const screen = {
    size: uniform(new Vector2(1, 1)),
    ratio: uniform(1),
    near: uniform(0.01),
    pixelAngle: uniform(0.001),
  };
  const sun = uniform(new Vector3());
  // Only the diffuse light of the galaxy: stars could be taken for small bodies.
  scene.backgroundNode = Fn(() => {
    const direction = varying(positionLocal).normalize().toVar();
    const axisA = cross(direction, vec3(0.31, 0.53, 0.79))
      .normalize()
      .toVar();
    const pixel = screen.pixelAngle;
    const footprint = { sizeA: pixel, sizeB: pixel, pixelAngle: pixel };
    const sky = { direction, axisA, axisB: cross(direction, axisA), ...footprint };
    return milkyWay(milkyWayMap, sky).mul(MILKY_WAY_BRIGHTNESS);
  })();
  const grid = new Ribbons(12 * GRID_SEGMENTS, 1, screen);
  const orbits = new Ribbons((known.length + 1) * 2 * ORBIT_SEGMENTS, 1, screen);
  const trails = new Ribbons((known.length + 1) * Trail.LENGTH, 1.8, screen);
  const spheres = new Spheres(known.length, sun);
  const points = new Points(smallCount, 1.8, SMALL_COLOR, screen);
  for (const { mesh } of [grid, orbits, trails, points, spheres]) scene.add(mesh);

  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, eye, { samples: options.quality === 'low' ? 0 : 4 });
  await scenePass.compileAsync(renderer);
  const image = scenePass.getTextureNode();
  const glow = bloom(image, 0.3, 0.6, 1.4);
  pipeline.outputNode = image.add(glow);

  const canvas = renderer.domElement;
  const layer = document.createElement('div');
  layer.className = 'technical-layer';
  const labels = new Labels(layer);
  const ring = document.createElement('div');
  ring.className = 'selection-ring';
  layer.append(ring);

  // ------------------------------------------------------------------ state
  const positions = new Float64Array(3 * known.length);
  const small = new Float64Array(3 * smallCount);
  const relative = new Float64Array(3 * known.length);
  const tracks = known.map(() => new Track());
  const selectedTrack = new Track();
  const colors = known.map(({ id }) => bodyColor(id));
  /** From the most to the least massive, which is the order of importance of the labels. */
  const byMass = known
    .map((_, i) => i)
    .sort((a, b) => (known[b]?.mass ?? 0) - (known[a]?.mass ?? 0));
  const conservation = new ConservationTracker();
  let massiveIds: readonly number[] = [];
  let firstSmallId = 0;
  let selected: number | null = null;
  let focus = 0;
  /** Moves the camera from the old focus to the new one. */
  let travel: { readonly from: Triple; readonly startDistance: number; time: number } | null = null;
  let travelDistance = 1;
  const show = { orbits: true, trails: true, labels: true, grid: true };
  let frames = 0;
  let version = 0;
  let width = 1;
  let height = 1;
  /** Radians covered by one pixel of the page. */
  let pixelAngle = 0.001;

  const controls = new OrbitControls(user, canvas);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.zoomSpeed = 1.6;
  controls.maxDistance = 300;

  const nameOf = (id: number): string => {
    const index = massiveIds.indexOf(id);
    return known[index]?.name ?? `Asteroid ${id - firstSmallId + 1}`;
  };

  /** Distance from which a body and what orbits it fill the view. */
  const goodDistance = (index: number): number => {
    let size = 0;
    tracks.forEach(({ parent }, i) => {
      if (parent !== index) return;
      const offset = [0, 1, 2].map(
        (k) => (positions[3 * i + k] ?? 0) - (positions[3 * index + k] ?? 0),
      );
      size = Math.max(size, Math.hypot(...offset));
    });
    if (index === 0) return definition.distance;
    return Math.max(size * 2.8, (known[index]?.radius ?? 0) * 12);
  };

  const placeUser = (distance: number, azimuth: number, elevation: number) => {
    const flat = Math.cos(elevation) * distance;
    user.position.set(
      Math.cos(azimuth) * flat,
      Math.sin(azimuth) * flat,
      Math.sin(elevation) * distance,
    );
    user.lookAt(0, 0, 0);
  };
  const degrees = Math.PI / 180;
  const azimuth = numberParameter(parameters, 'azimuth', -70, -360, 360) * degrees;
  const elevation = numberParameter(parameters, 'elevation', 32, -89, 89) * degrees;
  /** Fixed path of the benchmark: from the outer planets to the inner ones. */
  const followPath = (progress: number) => {
    placeUser(75 * (3 / 75) ** progress, azimuth + progress * 2, elevation);
  };

  const setFocus = (index: number) => {
    if (index === focus) return;
    const from: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k += 1) from[k] = positions[3 * focus + k] ?? 0;
    travel = { from, startDistance: user.position.length(), time: 0 };
    focus = index;
    travelDistance = goodDistance(index);
  };

  const setLimits = () => {
    controls.minDistance = travel ? 0 : (known[focus]?.radius ?? 0) * 1.6;
  };

  // The initial view can be written in the page address.
  const startFocus = known.findIndex(({ id }) => id === parameters.get('focus'));
  const startSelection = known.findIndex(({ id }) => id === parameters.get('select'));

  // ------------------------------------------------------------------ frame
  const viewCenter: [number, number, number] = [0, 0, 0];
  /** Position of the camera in the coordinates of the simulation. */
  const camera: [number, number, number] = [0, 0, 0];
  const projected = new Vector3();
  const project = (track: Track, x: number, y: number, z: number) => {
    projected.set(x, y, z);
    track.distance = projected.length();
    projected.applyMatrix4(eye.matrixWorldInverse);
    track.inFront = projected.z < 0;
    projected.applyMatrix4(eye.projectionMatrix);
    track.x = (projected.x * 0.5 + 0.5) * width;
    track.y = (0.5 - projected.y * 0.5) * height;
  };

  const start = (state: TimedState) => {
    massiveIds = [...state.bodies.massive.ids];
    firstSmallId = state.bodies.small.ids[0] ?? 0;
    updateParents(state);
    if (startFocus > 0) focus = startFocus;
    if (startSelection >= 0) selected = massiveIds[startSelection] ?? null;
    const distance = numberParameter(parameters, 'distance', goodDistance(focus), 1e-6, 300);
    placeUser(distance, azimuth, elevation);
    controls.update();
  };

  const updateParents = (state: TimedState) => {
    tracks.forEach((track, i) => {
      const parent = findParent(state, readBody(state, 'massive', i));
      if (parent !== track.parent) track.trail.clear();
      track.parent = parent;
    });
  };

  const moveCamera = (delta: number, pathProgress: number | null) => {
    for (let k = 0; k < 3; k += 1) viewCenter[k] = positions[3 * focus + k] ?? 0;
    if (pathProgress !== null) {
      followPath(pathProgress);
    } else {
      if (travel) {
        travel.time += delta / TRAVEL_TIME;
        const progress = smooth(0, 1, travel.time);
        // The distance changes by equal factors, because sizes differ by many orders of magnitude.
        const distance = travel.startDistance * (travelDistance / travel.startDistance) ** progress;
        const apart = Math.hypot(...viewCenter.map((v, k) => v - (travel?.from[k] ?? 0)));
        // The view moves sideways at the rhythm of the zoom: no body crosses the screen in a jump.
        const change = travel.startDistance - travelDistance;
        const share =
          Math.abs(change) > 1e-3 * apart ? (travel.startDistance - distance) / change : progress;
        for (let k = 0; k < 3; k += 1) {
          const from = travel.from[k] ?? 0;
          viewCenter[k] = from + ((viewCenter[k] ?? 0) - from) * share;
        }
        user.position.setLength(distance);
        if (travel.time >= 1) travel = null;
      }
      setLimits();
      controls.update(delta);
    }
    user.updateMatrixWorld();
    camera[0] = viewCenter[0] + user.position.x;
    camera[1] = viewCenter[1] + user.position.y;
    camera[2] = viewCenter[2] + user.position.z;
    eye.quaternion.copy(user.quaternion);
    eye.updateMatrixWorld();
  };

  const drawGrid = () => {
    if (!show.grid) return;
    const size = user.position.length();
    const [x, y, z] = [
      viewCenter[0] - camera[0],
      viewCenter[1] - camera[1],
      viewCenter[2] - camera[2],
    ];
    // Round numbers in the unit of the labels.
    const unit = size > 0.2 ? 1 : KILOMETER;
    const lowest = Math.floor(Math.log10(size / unit)) - 2;
    for (let power = lowest; power < lowest + 4; power += 1) {
      for (const digit of [1, 2, 5]) {
        const radius = digit * 10 ** power * unit;
        const ratio = radius / size;
        const opacity = 0.5 * smooth(0.06, 0.2, ratio) * (1 - smooth(0.9, 2.2, ratio));
        if (opacity < 0.01) continue;
        for (let i = 0; i < GRID_SEGMENTS; i += 1) {
          const [c0, s0] = CIRCLE[i] ?? [1, 0];
          const [c1, s1] = CIRCLE[i + 1] ?? [1, 0];
          grid.add(
            x + radius * c0,
            y + radius * s0,
            z,
            opacity,
            x + radius * c1,
            y + radius * s1,
            z,
            opacity,
            GRID_COLOR,
          );
        }
        const angle = Math.atan2(user.position.y, user.position.x) + 0.5;
        project(gridTrack, x + radius * Math.cos(angle), y + radius * Math.sin(angle), z);
        if (gridTrack.inFront) {
          gridLabels.push({
            text: formatDistance(radius),
            x: gridTrack.x + 4,
            y: gridTrack.y,
            opacity: Math.min(opacity * 2, 1),
          });
        }
      }
    }
  };
  const gridTrack = new Track();
  const gridLabels: { text: string; x: number; y: number; opacity: number }[] = [];

  const point = new Float64Array(3);
  /** Draws the ellipse of a body, with more points near it, so that the line meets the body. */
  const drawOrbit = (
    { position, velocity, mu, shown }: OrbitState,
    parentIndex: number,
    color: LinearColor,
    opacity: number,
  ) => {
    const ellipse = findEllipse(position, velocity, mu);
    if (!ellipse) return;
    const x = relative[3 * parentIndex] ?? 0;
    const y = relative[3 * parentIndex + 1] ?? 0;
    const z = relative[3 * parentIndex + 2] ?? 0;
    const anomaly = findAnomaly(ellipse, shown);
    let [px, py, pz] = [0, 0, 0];
    for (let i = -ORBIT_SEGMENTS; i <= ORBIT_SEGMENTS; i += 1) {
      const turn = Math.PI * Math.sign(i) * Math.abs(i / ORBIT_SEGMENTS) ** 2.2;
      pointOnEllipse(ellipse, anomaly + turn, point);
      const [nx, ny, nz] = [x + (point[0] ?? 0), y + (point[1] ?? 0), z + (point[2] ?? 0)];
      if (i > -ORBIT_SEGMENTS) orbits.add(px, py, pz, opacity, nx, ny, nz, opacity, color);
      [px, py, pz] = [nx, ny, nz];
    }
  };

  const drawTrail = (
    { trail, parent }: Track,
    target: Triple,
    color: LinearColor,
    opacity: number,
  ) => {
    if (trail.count === 0 || opacity <= 0) return;
    const x = relative[3 * parent] ?? 0;
    const y = relative[3 * parent + 1] ?? 0;
    const z = relative[3 * parent + 2] ?? 0;
    const { count } = trail;
    const fade = (i: number) => {
      const age = (count - i) / Trail.LENGTH;
      return opacity * (1 - age) ** 1.5;
    };
    for (let i = 0; i < count; i += 1) {
      const last = i === count - 1;
      trails.add(
        x + trail.get(i, 0),
        y + trail.get(i, 1),
        z + trail.get(i, 2),
        fade(i),
        last ? target[0] : x + trail.get(i + 1, 0),
        last ? target[1] : y + trail.get(i + 1, 1),
        last ? target[2] : z + trail.get(i + 1, 2),
        fade(i + 1),
        color,
      );
    }
  };

  /** Orbit of the center of mass of a body with everything that orbits it. */
  const describeGroup = (state: TimedState, index: number): OrbitState => {
    const parentIndex = tracks[index]?.parent ?? 0;
    const parent = readBody(state, 'massive', parentIndex);
    const members = tracks.flatMap((track, i) =>
      i === index || track.parent === index ? [{ i, body: readBody(state, 'massive', i) }] : [],
    );
    const total = members.reduce((sum, { body }) => sum + body.mass, 0);
    const average = (value: (member: (typeof members)[number], axis: 0 | 1 | 2) => number) =>
      AXES.map(
        (axis) =>
          members.reduce((sum, member) => sum + member.body.mass * value(member, axis), 0) / total,
      ) as unknown as Triple;
    return {
      position: average(({ body }, k) => body.position[k] - parent.position[k]),
      velocity: average(({ body }, k) => body.velocity[k] - parent.velocity[k]),
      mu: GRAVITY * (total + parent.mass),
      shown: average(
        ({ i }, k) => (positions[3 * i + k] ?? 0) - (positions[3 * parentIndex + k] ?? 0),
      ),
    };
  };

  const drawMassive = (state: TimedState) => {
    let nearest = Infinity;
    known.forEach((body, i) => {
      const track = tracks[i];
      if (!track) return;
      const x = (positions[3 * i] ?? 0) - camera[0];
      const y = (positions[3 * i + 1] ?? 0) - camera[1];
      const z = (positions[3 * i + 2] ?? 0) - camera[2];
      relative.set([x, y, z], 3 * i);
      project(track, x, y, z);
      if (track.parent >= 0) {
        const p = 3 * track.parent;
        const dx = (positions[3 * i] ?? 0) - (positions[p] ?? 0);
        const dy = (positions[3 * i + 1] ?? 0) - (positions[p + 1] ?? 0);
        const dz = (positions[3 * i + 2] ?? 0) - (positions[p + 2] ?? 0);
        track.trail.update(dx, dy, dz);
        track.orbitSize = Math.hypot(dx, dy, dz) / track.distance / pixelAngle;
        track.visibility = smooth(HIDDEN_ORBIT, VISIBLE_ORBIT, track.orbitSize);
      }
      const marker = MARKER_RADIUS[body.kind] * pixelAngle * track.distance;
      const radius = Math.max(body.radius, marker * (0.4 + 0.6 * track.visibility));
      track.size = radius / track.distance / pixelAngle;
      nearest = Math.min(nearest, track.distance - radius);
      if (track.visibility > 0 || selected === massiveIds[i]) {
        const color = colors[i] ?? SMALL_COLOR;
        if (body.kind === 'star') {
          const [r, g, b] = color;
          const bright = [r, g, b].map((v) => v * STAR_BRIGHTNESS) as unknown as LinearColor;
          spheres.add(x, y, z, radius, bright, 1);
        } else {
          // An enlarged marker only shows where the body is. Light appears when the real size does.
          spheres.add(x, y, z, radius, color, 1 - smooth(1, 3, body.radius / marker));
        }
      }
    });
    sun.value.set(relative[0] ?? 0, relative[1] ?? 0, relative[2] ?? 0);
    screen.near.value = eye.near = Math.min(Math.max(nearest * 0.3, 1e-8), 0.05);
    eye.updateProjectionMatrix();

    known.forEach((_, i) => {
      const track = tracks[i];
      if (!track || track.parent < 0 || track.visibility === 0) return;
      const color = colors[i] ?? SMALL_COLOR;
      const active = selected === massiveIds[i];
      if (show.orbits) {
        const opacity = track.visibility * (active ? 0.6 : 0.24);
        drawOrbit(describeGroup(state, i), track.parent, color, opacity);
      }
      if (show.trails) {
        const target = [0, 1, 2].map((k) => relative[3 * i + k] ?? 0) as unknown as Triple;
        drawTrail(track, target, color, track.visibility);
      }
    });
  };

  const drawSmall = (count: number) => {
    const target = points.positions;
    for (let i = 0; i < 3 * count; i += 3) {
      target[i] = (small[i] ?? 0) - camera[0];
      target[i + 1] = (small[i + 1] ?? 0) - camera[1];
      target[i + 2] = (small[i + 2] ?? 0) - camera[2];
    }
    points.finish(count);
  };

  /** The selected small body is the only one with an orbit and a trail. */
  const drawSelectedSmall = (state: TimedState, index: number) => {
    const reading = readBody(state, 'small', index);
    const track = selectedTrack;
    track.parent = findParent(state, reading);
    const position = [0, 1, 2].map((k) => small[3 * index + k] ?? 0) as unknown as Triple;
    const place = position.map((v, k) => v - (camera[k] ?? 0)) as unknown as Triple;
    project(track, ...place);
    track.size = 2;
    if (track.parent < 0) return;
    const parent = readBody(state, 'massive', track.parent);
    const offset = position.map(
      (v, k) => v - (positions[3 * track.parent + k] ?? 0),
    ) as unknown as Triple;
    track.trail.update(...offset);
    if (show.orbits) {
      const orbit = {
        position: AXES.map((k) => reading.position[k] - parent.position[k]) as unknown as Triple,
        velocity: AXES.map((k) => reading.velocity[k] - parent.velocity[k]) as unknown as Triple,
        mu: GRAVITY * (parent.mass + reading.mass),
        shown: offset,
      };
      drawOrbit(orbit, track.parent, SMALL_COLOR, 0.5);
    }
    if (show.trails) drawTrail(track, place, SMALL_COLOR, 1);
  };

  const drawLabels = (selection: { kind: BodyKind; index: number } | null) => {
    labels.begin();
    if (show.labels) {
      const add = (index: number) => {
        const track = tracks[index];
        const active = selected === massiveIds[index];
        if (!track?.inFront || (!active && track.orbitSize < LABELED_ORBIT)) return;
        const opacity = active ? 1 : smooth(LABELED_ORBIT, LABELED_ORBIT * 1.4, track.orbitSize);
        labels.add(
          known[index]?.name ?? '',
          track.x + track.size + 7,
          track.y,
          active ? 'selected' : 'body',
          opacity,
        );
      };
      if (selection?.kind === 'massive') add(selection.index);
      if (selection?.kind === 'small' && selectedTrack.inFront && selected !== null) {
        labels.add(nameOf(selected), selectedTrack.x + 16, selectedTrack.y, 'selected');
      }
      for (const index of byMass) if (index !== selection?.index) add(index);
      for (const { text, x, y, opacity } of gridLabels) labels.add(text, x, y, 'grid', opacity);
    }
    labels.finish();

    const track = selection?.kind === 'massive' ? tracks[selection.index] : selectedTrack;
    const visible = selection !== null && track?.inFront === true;
    ring.style.opacity = visible ? '1' : '0';
    if (visible) {
      const size = 2 * Math.max(track.size + 6, 11);
      ring.style.width = ring.style.height = `${size.toFixed(1)}px`;
      ring.style.transform = `translate(${(track.x - size / 2).toFixed(1)}px, ${(track.y - size / 2).toFixed(1)}px)`;
    }
  };

  // -------------------------------------------------------------- selection
  const select = (id: number | null) => {
    if (id !== selected) selectedTrack.trail.clear();
    selected = id;
  };

  /** Identifier of the body under a point of the page, or null. */
  const pick = (x: number, y: number): number | null => {
    const state = timeline.latest;
    if (!state) return null;
    let best = null as number | null;
    let shortest = CLICK_DISTANCE;
    tracks.forEach((track, i) => {
      if (!track.inFront || track.visibility < 0.3) return;
      const distance = Math.max(Math.hypot(track.x - x, track.y - y) - track.size, 0);
      if (distance < shortest) {
        shortest = distance;
        best = massiveIds[i] ?? null;
      }
    });
    if (best !== null) return best;
    const candidate = new Track();
    const { ids, count } = state.bodies.small;
    for (let i = 0; i < count; i += 1) {
      project(
        candidate,
        (small[3 * i] ?? 0) - camera[0],
        (small[3 * i + 1] ?? 0) - camera[1],
        (small[3 * i + 2] ?? 0) - camera[2],
      );
      const distance = Math.hypot(candidate.x - x, candidate.y - y);
      if (candidate.inFront && distance < shortest) {
        shortest = distance;
        best = ids[i] ?? null;
      }
    }
    return best;
  };

  let pressed: { x: number; y: number } | null = null;
  const onPointerDown = (event: PointerEvent) => {
    pressed = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: PointerEvent) => {
    const start = pressed;
    pressed = null;
    // A longer movement turns the camera.
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
    const box = canvas.getBoundingClientRect();
    select(pick(event.clientX - box.left, event.clientY - box.top));
  };
  const focusOn = (id: number) => {
    const index = massiveIds.indexOf(id);
    if (index >= 0) setFocus(index);
  };
  const onDoubleClick = () => {
    if (selected !== null) focusOn(selected);
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('dblclick', onDoubleClick);

  const readInspector = (): InspectorState | null => {
    const state = timeline.latest;
    if (!state) return null;
    const place = selected === null ? null : locateBody(state, selected);
    let selection: InspectorState['selection'] = null;
    if (place) {
      const reading = readBody(state, place.kind, place.index);
      const parentIndex = findParent(state, reading);
      const parent = parentIndex < 0 ? null : readBody(state, 'massive', parentIndex);
      selection = {
        reading,
        name: nameOf(reading.id),
        canFocus: place.kind === 'massive',
        focused: place.kind === 'massive' && place.index === focus,
        parent: parent && {
          name: nameOf(parent.id),
          distance: Math.hypot(...reading.position.map((v, k) => v - (parent.position[k] ?? 0))),
          speed: Math.hypot(...reading.velocity.map((v, k) => v - (parent.velocity[k] ?? 0))),
        },
      };
    }
    return { selection, conservation: conservation.measure(state) };
  };

  return {
    bodyCount: known.length + smallCount,
    clock,
    overlay: layer,
    inspector: {
      bodies: known.map(({ name, parent }, index) => ({
        index,
        name,
        parent: known.find(({ id }) => id === parent)?.name ?? null,
      })),
      read: readInspector,
      select,
      selectIndex: (index) => select(massiveIds[index] ?? null),
      focus: focusOn,
    },
    toggles: (
      [
        ['Orbits', 'orbits'],
        ['Trails', 'trails'],
        ['Labels', 'labels'],
        ['Grid', 'grid'],
      ] as const
    ).map(([label, key]) => ({
      label,
      on: show[key],
      set(on: boolean) {
        show[key] = on;
      },
    })),
    resize(pageWidth, pageHeight) {
      width = pageWidth;
      height = pageHeight;
      const ratio = renderer.getPixelRatio();
      screen.ratio.value = ratio;
      screen.size.value.set(width * ratio, height * ratio);
      user.aspect = eye.aspect = width / height;
      user.updateProjectionMatrix();
      eye.updateProjectionMatrix();
      pixelAngle = (2 * Math.tan((eye.fov * Math.PI) / 360)) / height;
      screen.pixelAngle.value = pixelAngle / ratio;
    },
    render(frame) {
      clock.advance(frame.delta);
      const view = timeline.view();
      if (view) {
        const state = view.to;
        interpolatePositions(view, 'massive', positions);
        const count = interpolatePositions(view, 'small', small);
        if (version === 0) start(state);
        version = state.bodies.version;
        frames += 1;
        if (frames % PARENT_REFRESH === 0) updateParents(state);
        conservation.measure(state);
        moveCamera(frame.delta, frame.pathProgress);
        for (const batch of [grid, orbits, trails, spheres]) batch.begin();
        gridLabels.length = 0;
        drawMassive(state);
        drawGrid();
        drawSmall(count);
        const selection = selected === null ? null : locateBody(state, selected);
        if (selection?.kind === 'small') drawSelectedSmall(state, selection.index);
        for (const batch of [grid, orbits, trails, spheres]) batch.finish();
        drawLabels(selection);
      }
      pipeline.render();
    },
    takePhysicsTime: () => timeline.physicsTime,
    details: () => {
      const state = timeline.latest;
      return {
        smallBodies: smallCount,
        requestedSpeed: simulation.speed,
        achievedSpeed: clock.total.days / clock.total.wantedDays,
        snapshotBuffersCreated: simulation.buffersCreated,
        conservation: state && conservation.measure(state),
      };
    },
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
      simulation.dispose();
      controls.dispose();
      pipeline.dispose();
      glow.dispose();
      milkyWayMap.dispose();
      labels.dispose();
      for (const item of [grid, orbits, trails, spheres, points]) item.dispose();
    },
  };
}

function define(definition: Definition): SceneDefinition {
  return { id: definition.id, create: (context) => create(definition, context) };
}

/** The Sun, planets, Pluto and 19 moons. */
export const solarSystemScene = define({
  id: 'solar-system',
  bodies: solarSystem,
  smallBodies: 0,
  speed: 4,
  distance: 5.2,
});

/** The Sun, planets, Pluto and 10,000 small bodies. */
export const stressScene = define({
  id: 'stress',
  bodies: planetsOnly,
  smallBodies: 10_000,
  speed: 10,
  distance: 10,
});
