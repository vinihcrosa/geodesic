import { smooth } from '../smooth';
import { uniform } from 'three/tsl';
import { Vector3, Vector4 } from 'three/webgpu';
import measured from '../data/measured-asteroids.json';
import { BeltScene } from '../render/asteroids/belt';
import { AsteroidMeshes } from '../render/asteroids/meshes';
import { quaternionFromAxes } from '../render/asteroids/turn';
import { ImpactScene, type Anchor } from '../render/impacts/impacts';
import { GasScene } from '../render/stream/gas';
import { findNeighbors, type Neighborhood } from '../render/stream/shape';
import type { Stream } from '../universe/streams';
import { Globes } from '../render/bodies/globe';
import { Star, SUN_TEMPERATURE, starlight } from '../render/bodies/star';
import { TextureStore } from '../render/bodies/textures';
import { createBackdrop } from '../render/lens/backdrop';
import { LensedDisk } from '../render/lens/disk';
import { Lens } from '../render/lens/lens';
import { Sight } from '../render/lens/sight';
import { createNoise } from '../render/noise-cube';
import { numberParameter } from '../render/options';
import { SETTINGS } from '../render/quality';
import { bodyColor, starTint } from '../render/palette';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { loadMilkyWay, milkyWay, stars } from '../render/sky';
import { loadStars } from '../render/star-catalog';
import { Stage } from '../render/stage';
import { GravityPointer } from '../render/gravity/pointer';
import { GravityViews } from '../render/gravity/views';
import { HoleDisks } from '../render/technical/hole-disks';
import { HoleMarks } from '../render/technical/hole-marks';
import { bentParts } from '../render/technical/bent-parts';
import { RecentPaths } from '../render/technical/recent-paths';
import { Labels } from '../render/technical/labels';
import { Spheres } from '../render/technical/markers';
import { Ribbons } from '../render/technical/ribbons';
import { GRAVITY } from '../sim/core';
import { LARGEST_BELT } from '../sim/belt';
import { describeGroup, eccentricityOf, traceOrbit } from '../sim/orbit-path';
import type { KnownBody } from '../sim/systems';
import type { Blast } from '../universe/aftermath';
import { RIPPLE_LENGTH } from '../universe/captures';
import { Course } from '../universe/course';
import { ENCOUNTERS, arrange, type Encounter } from '../universe/encounters';
import { GravityControls } from '../universe/gravity-controls';
import { shownLight, turnDisk } from '../universe/accretion';
import { BELT, Explorer, SYSTEM } from '../universe/explorer';
import { CameraInput } from '../universe/input';
import { SMALL_WORLDS } from '../universe/hole-scenes';
import { lampsAt, temperatureOf } from '../universe/stars';
import type { Triple } from '../sim/messages';
import { LensGuide } from './lens-guide';
import { formatDuration } from '../ui/format';
import { FRAGMENTS, World } from '../universe/world';

const DEGREE = Math.PI / 180;
const HOUR = 1 / 24;
/** Asteroids of the main belt, unless the address of the page has another number. */
const ASTEROIDS = 10_000;
/** In cinematic mode, asteroids smaller than this radius on the page are brighter, in pixels. */
const SMALLEST_ASTEROID = 1.15;
/** Radius of the points that mark the asteroids in real mode, in pixels of the page. */
const MARKER = 0.75;
/** Brightness of the sky next to the one of a planet. */
const GALAXY = 0.5;
const STARS = 0.6;
/** Segments on each side of a body along its orbit, and as many around the closest point. */
const ORBIT_SEGMENTS = 64;
/** Room for the parts of the segments that the light of a black hole bends most. */
const MORE_SEGMENTS = 4096;
/** The orbit of a black hole starts outside of it and of its disk, in horizon radii. */
const OWN_ORBIT = [7, 16] as const;
/** Brightness of the Sun when it is only a point. */
const STAR_POINT = 30;
/** Color of the light of a disk on everything around it, and the brightness on screen that gives all of it. */
const DISK_LIGHT: Triple = [1.08, 0.98, 0.86];
const DISK_FULL = 0.8;
/** Smallest radius of a body on the page, in pixels. */
const SMALLEST_RADIUS = 2;
/** Up to this distance from a black hole, in horizon radii, an orbit turns by itself too fast to be drawn
 * as an ellipse: by half a degree in each turn. */
const BENT_ORBITS = 1000;
/** Around a black hole, the ellipse of an orbit more eccentric than this one is not drawn. */
const PASSING = 0.9;
/** Smallest radius of the second image of a point next to a black hole, in pixels. */
const FAINTEST_POINT = 0.35;
/** An orbit appears when its radius on the page is between these values, in pixels. */
const HIDDEN_ORBIT = 14;
const VISIBLE_ORBIT = 40;
/** A click also finds a body this far from it, in pixels. */
const CLICK_DISTANCE = 14;
/** The same for asteroids of the belt, which are many, and the smallest one that a click finds. */
const ASTEROID_CLICK = 6;
const SMALLEST_CLICK = 1;

/** Lines of the path of a new body, with its marks. */
const MOST_LAUNCH_LINES = 2400;
const PATH_COLOR: Triple = [0.36, 0.56, 1.1];
/** The path of something that no orbit can hold: it is inside the last stable one. */
const FALLING_COLOR: Triple = [1.5, 0.5, 0.2];
const IMPACT_COLOR: Triple = [1.3, 0.3, 0.12];
const ARROW_COLOR: Triple = [0.9, 0.92, 1];
/** Smallest radius of a mark, and length of the head of the arrow, in pixels. */
const MARK_SIZE = 7;
const ARROW_HEAD = 11;

/** The name of an asteroid is visible up to this distance, in AU. */
const NEAR_NAMES = 0.6;

/** A disk with at least this radius hides the names of what is behind it, in pixels. */
const LARGE_DISK = 8;

/** Place of a body on the page. */
interface Mark {
  x: number;
  y: number;
  /** Radius in pixels, without the changes of a black hole that is in front. */
  size: number;
  /** Radius that a name has to leave free: also the one of the shadow of a black hole. */
  reach: number;
  /** Distance to the camera in AU. */
  distance: number;
  inFront: boolean;
  /** From 0, too close to its parent to be told apart, to 1. */
  visibility: number;
}

async function create(context: SceneContext): Promise<SceneInstance> {
  const { renderer, options, previous, showProblem, replace } = context;
  const { parameters } = options;
  const quality = SETTINGS[options.quality];
  /** A small world of the address, instead of the solar system. */
  const lesson = SMALL_WORLDS.find(({ id }) => id === parameters.get('lesson'));
  const choices = {
    speed: numberParameter(parameters, 'speed', lesson?.speed ?? HOUR, 1e-6, 1e5),
    mode: (parameters.get('mode') ?? lesson?.mode) === 'real' ? 'real' : 'cinematic',
    asteroids: lesson
      ? 0
      : Math.round(numberParameter(parameters, 'bodies', ASTEROIDS, 0, LARGEST_BELT)),
    bodies: lesson?.bodies,
    ring: lesson?.ring && {
      ...lesson.ring,
      count: Math.round(numberParameter(parameters, 'bodies', lesson.ring.count, 1, 40_000)),
    },
    onProblem: showProblem,
  } as const;
  const world = previous instanceof World ? previous : await World.start(choices);
  if (previous === null) {
    world.gravity = new GravityControls(parameters.get('field') ?? lesson?.views);
  }
  const { bodies, navigator, places, radii } = world;
  /** Place of each body in the lists, which stays the same while the body exists. */
  const slots = bodies.map((_, i) => i);
  const explorer = new Explorer(world);
  if (lesson && previous === null) {
    explorer.begin(lesson);
    world.holesMarked = lesson.marks ?? false;
    for (const name of lesson.clocks ?? []) {
      explorer.toggleClock(bodies.findIndex((body) => body.name === name));
    }
  }
  // The world on screen continues until the other one is complete.
  explorer.replace = async (saved) => {
    const next = await World.start({ ...choices, saved });
    next.gravity = world.gravity;
    try {
      await replace(next);
    } catch (error) {
      next.dispose();
      throw error;
    }
  };
  const store = new TextureStore(renderer, quality);
  const [milkyWayMap, starCatalog, noise] = await Promise.all([
    loadMilkyWay(),
    loadStars(),
    createNoise(),
  ]);

  // ------------------------------------------------------------------ image
  const stage = new Stage(renderer, quality.samples);
  const { screen } = stage;
  const sun = uniform(new Vector3());
  const lens = new Lens();
  const guide = new LensGuide(world);
  stage.scene.backgroundNode = createBackdrop(lens, screen.pixelAngle, (footprint) =>
    milkyWay(milkyWayMap, footprint)
      .mul(GALAXY)
      .add(stars(starCatalog, footprint).mul(screen.pointLight).mul(STARS)),
  );
  const spheres = new Spheres(2 * bodies.length, sun);
  const orbits = new Ribbons(bodies.length * 4 * ORBIT_SEGMENTS + MORE_SEGMENTS, 1, screen, lens);
  const launchLines = new Ribbons(MOST_LAUNCH_LINES, 1.75, screen, lens);
  const holeMarks = new HoleMarks(screen, lens);
  const holeDisks = new HoleDisks();
  const lensedDisk = new LensedDisk(lens, stage, noise);
  if (parameters.get('colors') === 'physical') world.diskColors = 'physical';
  const recentPaths = new RecentPaths(screen, lens);
  const sunTemperature = numberParameter(parameters, 'temperature', SUN_TEMPERATURE, 2000, 40_000);
  /** The Sun keeps the one that was measured until it receives a large mass. */
  const heatOf = (body: KnownBody) =>
    body.id === 'sun' && Math.abs(body.mass - 1) < 0.01 ? sunTemperature : temperatureOf(body);
  /** The models of the stars by place, and their light. */
  const starModels = new Map<number, Star>();
  const starlights = new Map<number, Triple>();
  /** The ones whose shaders exist. */
  const readyStars = new Set<number>();
  const starColor = uniform(new Vector3());
  let sunAge = 0;
  /** See Star.place. Negative before the first frame. */
  let glare = -1;
  stage.scene.add(spheres.mesh, orbits.mesh, launchLines.mesh, recentPaths.mesh);
  stage.scene.add(holeMarks.mesh, holeDisks.mesh, lensedDisk.group);
  const createStar = (slot: number, body: KnownBody): Star => {
    const model = new Star(noise, new Sight(lens), heatOf(body), slot);
    starModels.set(slot, model);
    stage.scene.add(model.surface, model.corona);
    return model;
  };
  bodies.forEach((body, slot) => {
    if (body.kind !== 'star') return;
    createStar(slot, body);
    readyStars.add(slot);
  });
  /** The look of a planet or moon. The others are drawn in another way. */
  const lookOf = ({ id, kind, look }: KnownBody) =>
    id === '' || kind === 'star' || kind === 'black-hole' || kind === 'asteroid'
      ? null
      : (look ?? id);
  // Uploads happen in the frame loop, which has not started yet.
  const uploads = setInterval(() => store.upload(), 4);
  const globes = await Globes.load(bodies.map(lookOf), store, stage, noise, quality.segments, lens);
  clearInterval(uploads);
  /** The asteroids whose shape a spacecraft measured, by the index of the body. */
  const rocks = bodies.map(({ id }) => {
    const shape = id === 'bennu' || id === 'eros' ? measured[id] : null;
    if (!shape) return null;
    const meshes = new AsteroidMeshes({
      name: id,
      levels: shape.levels,
      shapes: 1,
      capacity: 1,
      edge: quality.asteroidEdge,
      store,
      star: sun,
      starColor,
      lens,
      pixelAngle: screen.pixelAngle,
      noise,
    });
    stage.scene.add(meshes.group);
    return meshes;
  });
  const beltLooks = Array.from({ length: world.belt.count }, (_, i) => world.lookOf(i));
  const belt = new BeltScene(beltLooks, world.rockRadii.length, {
    edge: quality.asteroidEdge,
    store,
    star: sun,
    starColor,
    noise,
    screen,
    lens,
    pixelAngle: screen.pixelAngle,
  });
  stage.scene.add(belt.group);
  const impactScene = new ImpactScene({
    budget: quality.particles,
    star: sun,
    starColor,
    pixelAngle: screen.pixelAngle,
    noise,
    lens,
  });
  stage.scene.add(impactScene.mesh);
  const gas = new GasScene(FRAGMENTS.streamTotal, lens, screen.pixelAngle);
  stage.scene.add(gas.mesh);
  /** The views of gravity, from the first time that one of them is visible. */
  let gravity: GravityViews | null = null;
  const openGravity = () => {
    gravity = new GravityViews(world, stage, renderer, world.gravity, quality.fieldLines, lens);
    return gravity.prepare();
  };
  await stage.prepare();
  if (world.gravity.active) await openGravity();

  const layer = document.createElement('div');
  layer.className = 'technical-layer';
  const labels = new Labels(layer);
  const gravityPointer = new GravityPointer(layer);
  const colors: Triple[] = slots.map(() => [1, 1, 1]);

  // ------------------------------------------------------------------ input
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  navigator.reducedMotion = () => motion.matches;

  /** Index of the body under a point of the page, or -1. */
  const pick = (x: number, y: number): number => {
    let best = -1;
    let shortest = CLICK_DISTANCE;
    marks.forEach((mark, i) => {
      if (!mark.inFront || mark.visibility < 0.3) return;
      const distance = Math.max(Math.hypot(mark.x - x, mark.y - y) - mark.reach, 0);
      // Of the bodies under the pointer, the closest one to the camera hides the others.
      const hidden =
        distance === shortest && best >= 0 && mark.distance > (marks[best]?.distance ?? 0);
      if (distance > shortest || hidden) return;
      shortest = distance;
      best = i;
    });
    if (shortest === 0) return best;
    const text = labels.find(x, y);
    return text === null ? best : bodies.findIndex(({ name }) => name === text);
  };
  const screenPlace = new Vector3();
  /** Asteroid of the belt under a point of the page, or -1. Only visible ones are found. */
  const pickAsteroid = (x: number, y: number): number => {
    const { beltPositions: positions, beltRadii } = world;
    const hole = lens.on.value === 1 ? marks[guide.hole] : undefined;
    /** Writes in `screenPlace` where a place relative to the camera is on the page. */
    const project = () => {
      screenPlace.applyMatrix4(stage.eye.matrixWorldInverse);
      if (screenPlace.z >= 0) return false;
      screenPlace.applyMatrix4(stage.eye.projectionMatrix);
      screenPlace.x = (screenPlace.x * 0.5 + 0.5) * stage.width;
      screenPlace.y = (0.5 - screenPlace.y * 0.5) * stage.height;
      return true;
    };
    let best = -1;
    let shortest = ASTEROID_CLICK;
    for (let i = 0; i < world.belt.count; i += 1) {
      const place = () =>
        screenPlace.set(
          (positions[3 * i] ?? 0) - stage.camera[0],
          (positions[3 * i + 1] ?? 0) - stage.camera[1],
          (positions[3 * i + 2] ?? 0) - stage.camera[2],
        );
      const size = (beltRadii[i] ?? 0) / place().length() / stage.pixelAngle;
      if (size < SMALLEST_CLICK && belt.points.marker.value === 0) continue;
      if (!project()) continue;
      if (hole) {
        // Its light bends away from the hole or towards it, but never to one side.
        const [ax, ay] = [screenPlace.x - hole.x, screenPlace.y - hole.y];
        const [bx, by] = [x - hole.x, y - hole.y];
        const aside = Math.abs(ax * by - ay * bx) / Math.max(Math.hypot(ax, ay), 1e-9);
        if (aside > 2 * (ASTEROID_CLICK + size) || ax * bx + ay * by < 0) continue;
        lens.see(place(), 0);
        if (!project()) continue;
      }
      const distance = Math.max(Math.hypot(screenPlace.x - x, screenPlace.y - y) - size, 0);
      if (distance >= shortest) continue;
      best = i;
      shortest = distance;
    }
    return best;
  };
  const visitAsteroidAt = (x: number, y: number) => {
    const asteroid = pickAsteroid(x, y);
    if (asteroid < 0 || asteroid === world.beltIndex(navigator.focus)) return;
    explorer
      .findAsteroid(asteroid)
      .then((entry) => entry && explorer.visitAsteroid(entry))
      .catch((error: unknown) => console.warn('The names could not be downloaded', error));
  };
  const canvas = renderer.domElement;
  const { launcher } = explorer;
  /** The pointer while the user places a new body, and where the drag started, in pixels. */
  let pointer: readonly [number, number] | null = null;
  let grip: readonly [number, number] = [0, 0];
  /** The pointer over the image, for the strength of gravity. */
  let hover: readonly [number, number] | null = null;
  const onLeave = () => (hover = null);
  canvas.addEventListener('pointerleave', onLeave);
  const input = new CameraInput(canvas, navigator, {
    onClick(x, y) {
      const index = pick(x, y);
      if (index < 0) visitAsteroidAt(x, y);
      else if (index !== navigator.focus) explorer.visit(index);
    },
    onDoubleClick(x, y) {
      if (launcher.active) return;
      const index = pick(x, y);
      if (index >= 0) explorer.visit(index);
    },
    onPress(x, y) {
      if (!launcher.active) return false;
      pointer = grip = [x, y];
      aim();
      launcher.press();
      return true;
    },
    onDrag(x, y) {
      pointer = [x, y];
    },
    onRelease() {
      aim();
      launcher.launch().catch((error: unknown) => showProblem(String(error)));
    },
    onAbandon: () => launcher.release(),
    onMove(x, y) {
      hover = [x, y];
      if (launcher.active) {
        pointer = grip = [x, y];
        canvas.style.cursor = 'crosshair';
        return;
      }
      canvas.style.cursor = pick(x, y) >= 0 || pickAsteroid(x, y) >= 0 ? 'pointer' : '';
    },
  });
  const sight = new Vector3();
  /** Writes in `sight` the direction from the camera to a point of the page. */
  const look = (x: number, y: number) => {
    const { width, height, eye } = stage;
    const high = Math.tan((eye.fov * DEGREE) / 2);
    return sight
      .set(((2 * x) / width - 1) * high * eye.aspect, (1 - (2 * y) / height) * high, -1)
      .applyQuaternion(eye.quaternion)
      .normalize();
  };
  /** Moves the new body to the place under the pointer, or shows it next to the center. */
  const aim = () => {
    if (!launcher.active) {
      pointer = null;
      return;
    }
    const { width, height } = stage;
    const [x, y] = pointer ?? [0.6 * width, 0.62 * height];
    look(x, y);
    const drag = pointer ? Math.hypot(x - grip[0], y - grip[1]) : 0;
    launcher.aim(stage.camera, [sight.x, sight.y, sight.z], drag);
  };
  /** The Sun, the planets and Pluto, for the keys with numbers. */
  const planets = bodies.flatMap(({ id, kind, added }, i) =>
    id === '' || kind === 'moon' || kind === 'asteroid' || added ? [] : [i],
  );
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea')) {
      return;
    }
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
    const planet = planets[Number(digit)];
    if (planet !== undefined && bodies[planet]?.id !== '') explorer.visit(planet);
    if (event.code === 'KeyH') explorer.visit(SYSTEM);
    if (event.code === 'KeyB' && explorer.asteroidCount > 0) explorer.visit(BELT);
  };
  window.addEventListener('keydown', onKeyDown);

  // ------------------------------------------------------------------ frame
  const marks: Mark[] = slots.map(() => ({
    x: 0,
    y: 0,
    size: 0,
    reach: 0,
    distance: 1,
    inFront: false,
    visibility: 1,
  }));
  const relative = new Float64Array(3 * bodies.length);
  /** Where each body is seen, after a black hole bent its light. */
  const apparent = new Float64Array(3 * bodies.length);
  const projected = new Vector3();
  const place = (index: number): [number, number, number] => [
    relative[3 * index] ?? 0,
    relative[3 * index + 1] ?? 0,
    relative[3 * index + 2] ?? 0,
  ];

  const appearance = (index: number): [number, number, number] => [
    apparent[3 * index] ?? 0,
    apparent[3 * index + 1] ?? 0,
    apparent[3 * index + 2] ?? 0,
  ];

  const pointCamera = () => {
    stage.setFraming(...explorer.shift);
    const { camera, forward } = navigator;
    camera.forEach((v, k) => {
      stage.camera[k] = v;
    });
    stage.eye.up.set(0, 0, 1);
    stage.eye.lookAt(...forward);
    stage.eye.updateMatrixWorld();
    stage.setNearest(Math.min(navigator.nearest, belt.nearest));
  };

  /** Finds the black hole that bends light, and how the camera moves around it. */
  const placeLens = (seconds: number) => {
    const distance = (i: number) => Math.hypot(...place(i));
    const hole = guide.choose((i) => (radii[i] ?? 0) / distance(i));
    if (hole < 0) {
      lens.clear();
      return;
    }
    guide.measure();
    const velocity = guide.follow(navigator.focus, seconds, motion.matches);
    bodies.forEach(({ id }, i) => {
      if (id !== '') guide.delay(i, relative);
    });
    lens.place(place(hole), radii[hole] ?? 1, velocity);
    lens.update(renderer);
  };

  const measureBodies = (seconds: number) => {
    const pixelAngle = stage.pixelAngle;
    for (let i = 0; i < relative.length; i += 1) {
      relative[i] = (places[i] ?? 0) - (stage.camera[i % 3] ?? 0);
    }
    placeLens(seconds);
    marks.forEach((mark, i) => {
      if (bodies[i]?.id === '') {
        mark.inFront = false;
        mark.size = mark.reach = 0;
        return;
      }
      projected.set(...place(i));
      mark.size = (radii[i] ?? 0) / projected.length() / pixelAngle;
      mark.reach = mark.size;
      if (i === guide.hole) mark.reach = lens.paths.edge / pixelAngle;
      else if (lens.on.value === 1 && lens.moves(projected, 0.05 * pixelAngle)) {
        lens.see(projected, 0);
      }
      projected.toArray(apparent, 3 * i);
      mark.distance = projected.length();
      projected.applyMatrix4(stage.eye.matrixWorldInverse);
      mark.inFront = projected.z < 0;
      projected.applyMatrix4(stage.eye.projectionMatrix);
      mark.x = (projected.x * 0.5 + 0.5) * stage.width;
      mark.y = (0.5 - projected.y * 0.5) * stage.height;
      const parent = world.parents[i] ?? -1;
      if (parent < 0) {
        mark.visibility = 1;
        return;
      }
      let apart = 0;
      for (let k = 0; k < 3; k += 1) {
        apart += ((places[3 * i + k] ?? 0) - (places[3 * parent + k] ?? 0)) ** 2;
      }
      const size = Math.sqrt(apart) / mark.distance / pixelAngle;
      mark.visibility = smooth(HIDDEN_ORBIT, VISIBLE_ORBIT, size);
    });
  };

  /** The planet of a moon, or the body itself. */
  const planetOf = (i: number) => (bodies[i]?.kind === 'moon' ? (world.parents[i] ?? i) : i);

  /** Bodies that can cast a shadow on each one: its planet and the moons of the same planet. */
  const neighbors: (readonly number[])[] = slots.map(() => []);
  /** Order of importance of the names: planets, from the largest one, and then moons. */
  let byImportance: readonly number[] = [];
  let version = -1;

  /** Follows the bodies that appear, change and disappear. */
  const refreshBodies = () => {
    if (world.roster.version === version) return;
    version = world.roster.version;
    bodies.forEach((body, slot) => {
      globes.dress(slot, lookOf(body));
      let star = starModels.get(slot);
      if (body.kind === 'star') {
        const temperature = heatOf(body);
        colors[slot] = body.id === 'sun' ? bodyColor('sun') : starTint(temperature);
        starlights.set(slot, starlight(temperature));
        if (!star) {
          star = createStar(slot, body);
          void stage.warm(star.surface, star.corona).then(() => {
            readyStars.add(slot);
            version = -1;
          });
        }
        star.visible = readyStars.has(slot);
        star.setTemperature(temperature);
      } else {
        colors[slot] = bodyColor(
          body.kind === 'black-hole' ? 'black-hole' : (body.look ?? body.id),
        );
        if (star) star.visible = false;
      }
      const planet = body.kind === 'moon' ? (world.scale.planets[slot] ?? -1) : slot;
      neighbors[slot] = slots.filter(
        (j) =>
          j !== slot &&
          bodies[j]?.kind !== 'star' &&
          planet >= 0 &&
          (j === planet || world.scale.planets[j] === planet),
      );
    });
    byImportance = bodies
      .map(({ kind, mass }, i) => ({
        i,
        value: mass + (kind === 'moon' || kind === 'asteroid' ? 0 : 1),
      }))
      .sort((a, b) => b.value - a.value)
      .map(({ i }) => i);
    for (let rock = world.belt.count; rock < world.rockRadii.length; rock += 1) {
      if ((world.rockRadii[rock] ?? 0) > 0) belt.setLook(rock, world.lookOf(rock));
    }
  };
  const shadows = slots.map(() => new Vector4());
  const star = new Vector3();
  const towards = new Vector3();
  const light = new Vector3();

  /**
   * The light at a place relative to the camera: its color in `light`, and in `star` the place that
   * it comes from. Two stars are mixed as in `lampsAt`. Returns the size of the star in the sky.
   */
  const receiveLight = (x: number, y: number, z: number): number => {
    const [cx, cy, cz] = stage.camera;
    const lamps = lampsAt(world.lamps, places, x + cx, y + cy, z + cz);
    let distance = 0;
    let size = 0;
    star.set(0, 0, 0);
    light.set(0, 0, 0);
    for (const { slot, share } of lamps) {
      towards.set(...place(slot));
      if (lamps.length === 1) star.copy(towards);
      towards.sub(new Vector3(x, y, z));
      const apart = towards.length();
      if (lamps.length > 1) star.addScaledVector(towards, share / apart);
      distance += share * apart;
      size += (share * (bodies[slot]?.radius ?? 0)) / apart;
      const [r, g, b] = starlights.get(slot) ?? [1, 1, 1];
      light.x += share * r;
      light.y += share * g;
      light.z += share * b;
    }
    if (lamps.length > 1) star.setLength(distance).add(new Vector3(x, y, z));
    // Without stars, a direction is still necessary.
    if (lamps.length === 0) star.set(x, y, z + 1);
    return size;
  };

  const drawBodies = (seconds: number) => {
    if (!world.clock.paused) sunAge += seconds;
    const away = bodies[navigator.focus]?.kind === 'star' ? 0 : 1;
    glare = glare < 0 ? away : glare + (away - glare) * (1 - Math.exp(-1.5 * seconds));
    for (const { slot } of world.stars) {
      const axes = world.rotation.axes.subarray(9 * slot, 9 * slot + 9);
      const size = marks[slot]?.size ?? 0;
      starModels
        .get(slot)
        ?.place(place(slot), radii[slot] ?? 0, axes, size, sunAge, glare, stage.pixelAngle);
    }
    for (const { hole, strength } of world.disks) {
      // The eye adapts to a disk as to a star, until it fades.
      const light = Math.min(shownLight(strength) / DISK_FULL, 1);
      const slot = world.roster.find(hole);
      starlights.set(slot, DISK_LIGHT.map((v) => v * light) as unknown as Triple);
    }
    // The asteroids share one light, the one where the camera is.
    receiveLight(0, 0, 0);
    sun.value.copy(star);
    starColor.value.copy(light);
    spheres.begin();
    marks.forEach((mark, i) => {
      shadows[i]?.set(...place(i), radii[i] ?? 0);
      const body = bodies[i];
      if (!body || body.id === '') return;
      const globe = globes.all[i];
      if (globe) globe.mesh.visible = mark.size > 0.4;
      // In cinematic mode, the asteroids of the belt are always visible as points.
      if (world.beltIndex(i) >= 0 && world.scale.mode === 'cinematic') return;
      if (body.kind === 'black-hole') {
        // A dark sphere, or a point when it would be too small.
        const seen = mark.size > SMALLEST_RADIUS;
        // The one that bends light already has its shadow in the sky.
        if (seen && i === guide.hole) return;
        const radius = seen ? (radii[i] ?? 0) : SMALLEST_RADIUS * stage.pixelAngle * mark.distance;
        spheres.add(...appearance(i), radius, seen ? [0, 0, 0] : (colors[i] ?? [1, 1, 1]), 1);
        return;
      }
      const smallest = SMALLEST_RADIUS * mark.visibility * stage.pixelAngle * mark.distance;
      // A point of light where the real size is too small to be seen, or its surface is not ready.
      const drawn = body.kind === 'star' ? readyStars.has(i) : body.kind === 'asteroid' || !!globe;
      const point = drawn ? 1 - smooth(0.8, 1.6, mark.size / SMALLEST_RADIUS) : 1;
      if (point > 0 && (mark.visibility > 0 || mark.size > 0.5)) {
        const [r, g, b] = colors[i] ?? [1, 1, 1];
        const strength = body.kind === 'star' ? STAR_POINT : point;
        const radius = drawn ? smallest : Math.max(smallest, radii[i] ?? 0);
        const light = [r * strength, g * strength, b * strength] as const;
        spheres.add(...appearance(i), radius, light, drawn ? 1 : 0);
        if (lens.on.value === 0) return;
        // The light that goes around the other side of the hole makes a second point.
        towards.set(...place(i));
        const { around, across } = lens.see(towards, 1);
        const size = radius * Math.sqrt(Math.min(around * across, 1));
        const there = towards.length();
        if (size > FAINTEST_POINT * stage.pixelAngle * mark.distance) {
          spheres.add(...towards.toArray(), (size * there) / mark.distance, light, drawn ? 1 : 0);
        }
      }
    });
    spheres.finish();
    globes.all.forEach((globe, i) => {
      const mark = marks[i];
      const body = bodies[i];
      if (!globe || !mark || !body) return;
      globe.adapt(mark.inFront ? mark.size : 0, seconds);
      if (!globe.mesh.visible) return;
      const enlarged = (radii[i] ?? 0) / body.radius;
      const [a, b, c] = body.axes;
      const lengths = [a * enlarged, b * enlarged, c * enlarged] as const;
      const center = place(i);
      globe.place(center, world.rotation.axes, 9 * i, lengths, mark.size, stage.pixelAngle);
      const starSize = receiveLight(...center);
      globe.damage(world.aftermath.damageOf(world.roster.ids[i] ?? 0));
      globe.illuminate({
        star,
        color: [light.x, light.y, light.z],
        starSize,
        shadows: (neighbors[i] ?? []).flatMap((j) => shadows[j] ?? []),
      });
    });
  };

  const turn = new Float64Array(4);
  const drawRocks = () => {
    rocks.forEach((rock, i) => {
      const mark = marks[i];
      if (!rock || !mark) return;
      // The shape is downloaded when it can be distinguished, or during the journey to it.
      if ((mark.inFront && mark.size > 1.5) || navigator.focus === i) rock.load();
      rock.begin();
      if (rock.ready && mark.inFront && mark.size > 0.4) {
        quaternionFromAxes(world.rotation.axes, 9 * i, turn);
        const [r, g, b] = colors[i] ?? [1, 1, 1];
        const pixels = mark.size * stage.screen.ratio.value;
        rock.add(
          ...place(i),
          radii[i] ?? 0,
          pixels,
          turn,
          0,
          [1, 1, 1],
          0,
          [r, g, b],
          bodies[i]?.id === 'eros' ? 1 : 0,
        );
      }
      rock.finish();
    });
  };

  const heat = new Float32Array(world.rockRadii.length);
  let anyHeat = false;
  /** The asteroids whose point of light is hot. */
  let warm = new Set<number>();
  /** Reads the heat of what an impact threw. */
  const warmRocks = () => {
    if (anyHeat) heat.fill(0);
    const now = new Set<number>();
    const set = (rock: number, id: number) => {
      const value = world.aftermath.heatOf(id);
      if (value <= 0.004) return;
      heat[rock] = value;
      now.add(rock);
      belt.warm(rock, value);
    };
    for (const [id, { rock }] of world.roster.fragments) set(rock, id);
    world.roster.rocks.forEach((rock, slot) => {
      if (rock >= 0) set(rock, world.roster.ids[slot] ?? 0);
    });
    // Also after an undo, when nothing says that they were hot.
    for (const rock of warm) if (!now.has(rock)) belt.warm(rock, 0);
    warm = now;
    anyHeat = now.size > 0;
  };

  const drawGravity = (seconds: number) => {
    if (!gravity) {
      if (!world.gravity.active) return;
      openGravity().catch((error: unknown) => showProblem(String(error)));
    }
    gravity?.update({
      seconds,
      focus: navigator.focus,
      sizeOf: (slot) => marks[slot]?.size ?? 0,
      still: motion.matches,
    });
    drawGravityPointer();
  };

  const pull = new Vector3();
  /** The real gravity at the place of the plane that is under the pointer, or on a body. */
  const drawGravityPointer = () => {
    gravityPointer.hide();
    if (!gravity || !hover || !world.gravity.active || !world.state) return;
    if (explorer.clean || launcher.active || navigator.travelling) return;
    const [x, y] = hover;
    look(x, y);
    const body = marks.findIndex(
      (mark) => mark.inFront && mark.size > 3 && Math.hypot(mark.x - x, mark.y - y) < mark.size,
    );
    const { center, normal } = gravity.surface;
    let distance: number;
    if (body >= 0) {
      // Where the line of sight meets the visible sphere.
      const along = sight.dot(pull.set(...place(body)));
      const aside = pull.lengthSq() - along * along;
      distance = along - Math.sqrt(Math.max((radii[body] ?? 0) ** 2 - aside, 0));
    } else {
      const facing = sight.x * normal[0] + sight.y * normal[1] + sight.z * normal[2];
      const height = normal.reduce(
        (sum, v, k) => sum + v * ((center[k] ?? 0) - (stage.camera[k] ?? 0)),
        0,
      );
      distance = height / facing;
      const limit = 4 * navigator.viewpoint.distance;
      if (!(distance > 0) || distance > limit) return;
    }
    const [cx, cy, cz] = stage.camera;
    const reading = gravity.field.read([
      cx + sight.x * distance,
      cy + sight.y * distance,
      cz + sight.z * distance,
    ]);
    if (reading.strength === 0) return;
    pull.set(...reading.direction).transformDirection(stage.eye.matrixWorldInverse);
    const name = bodies[reading.main]?.name ?? '';
    const across = [pull.x, pull.y] as const;
    gravityPointer.show(x, y, reading, name === 'Sun' ? 'the Sun' : name, across, stage.width);
  };

  const [before, after, pole] = [new Vector3(), new Vector3(), new Vector3()];
  /** Axis and angle that take a direction to the one where the same place of the ground is now. */
  const groundTurn = (slot: number, normal: Triple, ground: Triple) => {
    const axes = world.rotation.axes.subarray(9 * slot, 9 * slot + 9);
    pole.set(...(bodies[slot]?.rotation.pole ?? ([0, 0, 1] as const)));
    before.set(...normal).projectOnPlane(pole);
    after.set(0, 0, 0);
    ground.forEach((v, axis) => {
      after.x += v * (axes[3 * axis] ?? 0);
      after.y += v * (axes[3 * axis + 1] ?? 0);
      after.z += v * (axes[3 * axis + 2] ?? 0);
    });
    after.projectOnPlane(pole);
    const along = before.dot(after);
    return [pole.x, pole.y, pole.z, Math.atan2(before.cross(after).dot(pole), along)] as const;
  };

  const gone = new Vector3();
  /** The body that was hit, or the place where it was. */
  const findAnchor = ({ anchor, normal, ground }: Blast): Anchor | null => {
    const slot = world.roster.find(anchor);
    if (slot >= 0) {
      const found = { center: place(slot), radius: radii[slot] ?? 0 };
      return ground ? { ...found, turn: groundTurn(slot, normal, ground) } : found;
    }
    const rock = world.rockOf(anchor);
    if (rock < 0) return null;
    gone.set(
      (world.rockPositions[3 * rock] ?? 0) - stage.camera[0],
      (world.rockPositions[3 * rock + 1] ?? 0) - stage.camera[1],
      (world.rockPositions[3 * rock + 2] ?? 0) - stage.camera[2],
    );
    return { center: [gone.x, gone.y, gone.z], radius: world.rockRadii[rock] ?? 0 };
  };
  /** Angle of an orbit at one radius from the center of a body, since an impact. */
  const turnOf = ({ anchor, time }: Blast): number => {
    const body = bodies[world.roster.find(anchor)];
    if (!body) return 0;
    const rate = Math.sqrt((GRAVITY * body.mass) / body.radius ** 3);
    return rate * (world.simulation.timeline.time - time);
  };
  const drawImpacts = () => {
    const { aftermath } = world;
    impactScene.calm.value = motion.matches ? 0.25 : 1;
    impactScene.update(aftermath.now, aftermath.blasts, findAnchor, turnOf);
  };

  const drawBelt = (seconds: number) => {
    if (!world.state) return;
    warmRocks();
    drawImpacts();
    belt.aim(stage.eye, renderer.coordinateSystem);
    belt.points.boost.value = world.scale.mode === 'real' ? 0 : SMALLEST_ASTEROID;
    belt.points.marker.value = world.scale.mode === 'real' && world.marked ? MARKER : 0;
    belt.update({
      positions: world.rockPositions,
      radii: world.rockRadii,
      camera: stage.camera,
      pixelAngle: stage.screen.pixelAngle.value,
      time: world.simulation.timeline.time,
      seconds,
      heat: anyHeat ? heat : null,
    });
  };

  const [rightward, upward] = [new Vector3(), new Vector3()];
  const neighborhoods = new WeakMap<Stream, Neighborhood>();
  /** What tides tore apart. */
  const drawGas = () => {
    rightward.setFromMatrixColumn(stage.eye.matrixWorld, 0);
    upward.setFromMatrixColumn(stage.eye.matrixWorld, 1);
    const axes = [rightward.toArray(), upward.toArray()] as const;
    const { streams, roster } = world;
    const pixels = stage.width * stage.height * stage.screen.ratio.value ** 2;
    gas.begin();
    for (const { stream, start, end, numbers } of streams.flows) {
      const own = streams.places.subarray(3 * start, 3 * end);
      let around = neighborhoods.get(stream);
      if (!around) {
        around = findNeighbors(numbers, own, stream.count);
        neighborhoods.set(stream, around);
      }
      const hole = roster.find(stream.center);
      gas.add(
        {
          ...stream,
          places: own,
          numbers,
          neighbors: around,
          right: axes[0],
          up: axes[1],
          camera: stage.camera,
          pixelAngle: stage.screen.pixelAngle.value,
          seen: world.scale.mode === 'real' ? stream.radius : stream.seen,
          age: streams.now - stream.born,
          hole:
            hole < 0
              ? null
              : {
                  place: [
                    places[3 * hole] ?? 0,
                    places[3 * hole + 1] ?? 0,
                    places[3 * hole + 2] ?? 0,
                  ],
                  radius: radii[hole] ?? 0,
                },
        },
        pixels,
      );
    }
    gas.finish();
  };

  /** The edge of each black hole, and the distances that matter around it. */
  const drawHoles = () => {
    holeMarks.begin();
    rightward.setFromMatrixColumn(stage.eye.matrixWorld, 0);
    upward.setFromMatrixColumn(stage.eye.matrixWorld, 1);
    const axes = [rightward.toArray(), upward.toArray()] as const;
    bodies.forEach((body, i) => {
      const mark = marks[i];
      if (body.kind !== 'black-hole' || !mark?.inFront || mark.size <= SMALLEST_RADIUS) return;
      const id = world.roster.ids[i];
      const normal = world.disks.find(({ hole }) => hole === id)?.axis ?? body.rotation.pole;
      const bends = i === guide.hole;
      const marked = world.holesMarked && !explorer.clean;
      const radius = radii[i] ?? 0;
      // The other holes are dark spheres, with a line around them.
      if (marked || !bends) holeMarks.add(place(i), radius, mark.size, normal, axes, marked);
      // Light that passes too close never arrives, so the hole looks larger than its horizon.
      const dark = bends ? mark.distance * Math.sin(lens.paths.edge) : radius;
      for (const { capture, age } of world.captures.ripples) {
        if (capture.hole !== id) continue;
        holeMarks.addRipple(place(i), dark, axes, age / RIPPLE_LENGTH, motion.matches);
      }
    });
    holeMarks.finish();
  };

  /** Moment of the last image, age of the animation of the disk, and how physical its colors are. */
  let diskMoment = world.simulation.timeline.time;
  let diskAge = 0;
  let physical = world.diskColors === 'physical' ? 1 : 0;
  /** The gas that turns around black holes. */
  const drawDisks = (seconds: number) => {
    holeDisks.begin();
    const { time } = world.simulation.timeline;
    const passed = time - diskMoment;
    diskMoment = time;
    const goal = world.diskColors === 'physical' ? 1 : 0;
    physical += (goal - physical) * (1 - Math.exp(-5 * seconds));
    lensedDisk.place(null, 1, 0, { physical });
    for (const disk of world.disks) {
      const i = world.roster.find(disk.hole);
      if (i < 0) continue;
      if (i === guide.hole) {
        const radius = bodies[i]?.radius ?? 1;
        if (!motion.matches && passed > 0) diskAge += turnDisk(passed, seconds, radius);
        const grown = world.diskGrowth.of(disk, world.simulation.timeline.time);
        lensedDisk.place(disk, radius, diskAge, { physical, grown });
        continue;
      }
      const [real, seen] = [bodies[i]?.radius ?? 0, radii[i] ?? 0];
      holeDisks.add(disk, place(i), real, seen, motion.matches ? 0 : world.streams.now);
    }
    holeDisks.finish();
  };

  /** The paths of what a black hole captured stay for some seconds. */
  const endPaths = (seconds: number) => {
    for (const { capture, age } of world.captures.ripples) {
      if (age > 0 || capture.body === '') continue;
      const hole = world.roster.find(capture.hole);
      if (hole >= 0) recentPaths.end(capture.body, capture.direction, bodies[hole]?.radius ?? 0);
    }
    recentPaths.linger(seconds, (id) => {
      const i = world.roster.slotOf(id);
      return i < 0
        ? null
        : { place: place(i), spread: (distance) => world.scale.spreadAround(i, distance) };
    });
  };

  const drawOrbits = (seconds: number) => {
    orbits.begin();
    recentPaths.begin();
    // Next to a body, the lines would only cross the view.
    const close = 1 - smooth(70, 190, marks[navigator.focus]?.size ?? 0);
    const { state, parents } = world;
    marks.forEach((mark, i) => {
      const parent = parents[i] ?? -1;
      if (!state || parent < 0 || mark.visibility === 0) return;
      // Their orbits cross those of the planets, so only the chosen one is drawn.
      const body = bodies[i];
      if (body?.kind === 'asteroid' && !body.added && i !== navigator.focus) return;
      if (!world.exists(i) || !world.exists(parent)) return;
      const [x, y, z] = place(parent);
      const center = bodies[parent];
      if (body && center?.kind === 'black-hole') {
        const real = (k: number) =>
          (world.positions[3 * i + k] ?? 0) - (world.positions[3 * parent + k] ?? 0);
        const position = [real(0), real(1), real(2)] as const;
        if (Math.hypot(...position) < BENT_ORBITS * center.radius) {
          recentPaths.add({
            id: body.id,
            center: center.id,
            place: [x, y, z],
            position,
            color:
              Math.hypot(...position) < 3 * center.radius
                ? FALLING_COLOR
                : (colors[i] ?? [1, 1, 1]),
            opacity: explorer.clean ? 0 : 0.75 * mark.visibility,
            spread: (distance) => world.scale.spreadFrom(parent, i, distance),
          });
          return;
        }
      }
      if (explorer.clean) return;
      const color = colors[i] ?? [1, 1, 1];
      // The line ends where the body fills the view.
      const opacity = 0.4 * close * mark.visibility * (1 - smooth(40, 200, mark.size));
      if (opacity === 0) return;
      const lensed = lens.on.value === 1 ? place(guide.hole) : null;
      const own = body?.kind === 'black-hole' ? place(i) : null;
      let drawing = false;
      let [lastX, lastY, lastZ, lastOpacity] = [0, 0, 0, 0];
      const orbit = describeGroup((j) => world.read(state, j), parents, world.positions, i);
      // What a black hole only drags along for a while has no orbit to show.
      if (center?.kind === 'black-hole' && eccentricityOf(orbit) > PASSING) return;
      traceOrbit(
        orbit,
        ORBIT_SEGMENTS,
        (rx, ry, rz, turn) => {
          const factor = world.scale.spreadFrom(parent, i, Math.sqrt(rx * rx + ry * ry + rz * rz));
          // Brighter behind the body, which shows the direction of the motion.
          const trail = turn > 0 ? 0.25 : 0.25 + 0.75 * (1 + turn / Math.PI) ** 2;
          const nextX = x + rx * factor;
          const nextY = y + ry * factor;
          const nextZ = z + rz * factor;
          let next = opacity * trail;
          if (own) {
            const away = Math.hypot(nextX - own[0], nextY - own[1], nextZ - own[2]);
            next *= smooth(...OWN_ORBIT, away / (radii[i] ?? 1));
          }
          if (drawing) {
            const parts = lensed
              ? bentParts(
                  lastX - lensed[0],
                  lastY - lensed[1],
                  lastZ - lensed[2],
                  nextX - lensed[0],
                  nextY - lensed[1],
                  nextZ - lensed[2],
                  ...lensed,
                )
              : 1;
            for (let k = 0; k < parts; k += 1) {
              const [a, b] = [k / parts, (k + 1) / parts];
              orbits.add(
                lastX + (nextX - lastX) * a,
                lastY + (nextY - lastY) * a,
                lastZ + (nextZ - lastZ) * a,
                lastOpacity + (next - lastOpacity) * a,
                lastX + (nextX - lastX) * b,
                lastY + (nextY - lastY) * b,
                lastZ + (nextZ - lastZ) * b,
                lastOpacity + (next - lastOpacity) * b,
                color,
              );
            }
          }
          drawing = true;
          lastX = nextX;
          lastY = nextY;
          lastZ = nextZ;
          lastOpacity = next;
        },
        [-x, -y, -z],
      );
    });
    orbits.finish();
    endPaths(explorer.clean ? Infinity : seconds);
    recentPaths.finish();
  };

  /** Texts next to the marks of the path, for `drawLabels`. */
  const notes: { text: string; x: number; y: number }[] = [];
  const [right, up, spot] = [new Vector3(), new Vector3(), new Vector3()];

  /** Shows where the pulls of two similar bodies cancel out. */
  const drawBalance = () => {
    if (!gravity || !world.gravity.active || !world.state || explorer.clean) return;
    const point = gravity.field.balance();
    if (!point) return;
    const [x, y, z] = point.map((v, k) => v - (stage.camera[k] ?? 0)) as [number, number, number];
    const size = 5 * stage.pixelAngle * Math.hypot(x, y, z);
    right.setFromMatrixColumn(stage.eye.matrixWorld, 0).multiplyScalar(size);
    up.setFromMatrixColumn(stage.eye.matrixWorld, 1).multiplyScalar(size);
    let last: Triple | null = null;
    for (let i = 0; i <= 24; i += 1) {
      const [c, s] = [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)];
      const next: Triple = [
        x + right.x * c + up.x * s,
        y + right.y * c + up.y * s,
        z + right.z * c + up.z * s,
      ];
      if (last) launchLines.add(...last, 0.95, ...next, 0.95, ARROW_COLOR);
      last = next;
    }
    spot.set(x, y, z).applyMatrix4(stage.eye.matrixWorldInverse);
    if (spot.z >= 0) return;
    spot.applyMatrix4(stage.eye.projectionMatrix);
    const left = (spot.x * 0.5 + 0.5) * stage.width + 11;
    notes.push({ text: 'Balance point', x: left, y: (0.5 - spot.y * 0.5) * stage.height });
  };

  /** The path of the body that the user launches, with the impact or the closest pass. */
  const drawLaunch = () => {
    launchLines.begin();
    notes.length = 0;
    const { drawing, arrow } = launcher;
    if (drawing && !explorer.clean) {
      const { path, reference, slot, slots, closest, opacity } = drawing;
      const [x, y, z] = place(reference);
      const { points, impact } = path;
      const color = impact ? IMPACT_COLOR : PATH_COLOR;
      const end = points[points.length - 4] || 1;
      const spreads =
        world.scale.planets[slot] === reference || bodies[reference]?.kind === 'black-hole';
      /** A place relative to the reference, where it is drawn. */
      const locate = (px: number, py: number, pz: number): Triple => {
        const factor = spreads ? world.scale.spreadAround(reference, Math.hypot(px, py, pz)) : 1;
        return [x + px * factor, y + py * factor, z + pz * factor];
      };
      let last: Triple | null = null;
      let before = 0;
      for (let i = 0; i < points.length; i += 4) {
        const next = locate(points[i + 1] ?? 0, points[i + 2] ?? 0, points[i + 3] ?? 0);
        // It fades with time, and an impact is clear to the end.
        const fade = opacity * (1 - (impact ? 0.35 : 0.8) * ((points[i] ?? 0) / end));
        if (last) launchLines.add(...last, before, ...next, fade, color);
        last = next;
        before = fade;
      }
      right.setFromMatrixColumn(stage.eye.matrixWorld, 0);
      up.setFromMatrixColumn(stage.eye.matrixWorld, 1);
      /** A circle that looks at the camera, with a text next to it. */
      const mark = (center: Triple, radius: number, tint: Triple, text: string) => {
        spot.set(...center);
        const pixel = stage.pixelAngle * spot.length();
        const size = Math.max(radius, MARK_SIZE * pixel);
        let previous: Triple | null = null;
        for (let i = 0; i <= 48; i += 1) {
          const [c, s] = [Math.cos((i * Math.PI) / 24) * size, Math.sin((i * Math.PI) / 24) * size];
          const next: Triple = [
            center[0] + right.x * c + up.x * s,
            center[1] + right.y * c + up.y * s,
            center[2] + right.z * c + up.z * s,
          ];
          if (previous) launchLines.add(...previous, opacity, ...next, opacity, tint);
          previous = next;
        }
        spot.applyMatrix4(stage.eye.matrixWorldInverse);
        if (spot.z >= 0) return;
        spot.applyMatrix4(stage.eye.projectionMatrix);
        notes.push({
          text,
          x: (spot.x * 0.5 + 0.5) * stage.width + size / pixel + 6,
          y: (0.5 - spot.y * 0.5) * stage.height,
        });
      };
      const visible = (body: number) => 1.12 * (radii[slots[body] ?? -1] ?? 0);
      const nameOf = (body: number) => bodies[slots[body] ?? -1]?.name ?? '';
      const when = (time: number) => `in ${formatDuration(time)}`;
      if (impact) {
        const { body, time, captured, torn } = impact;
        mark(
          locate(...impact.place),
          visible(body),
          IMPACT_COLOR,
          `${torn ? 'Torn apart by' : captured ? 'Falls into' : 'Hits'} ${nameOf(body)} ${when(time)}`,
        );
      } else if (path.closest[closest]) {
        const pass = path.closest[closest];
        mark(locate(...pass.position), 0, PATH_COLOR, `Closest to ${nameOf(pass.body)}`);
        mark(locate(...pass.place), visible(pass.body), PATH_COLOR, when(pass.time));
      }
    }
    if (arrow) {
      const relativeTo = (point: Triple): Triple => [
        point[0] - stage.camera[0],
        point[1] - stage.camera[1],
        point[2] - stage.camera[2],
      ];
      const [from, to] = [relativeTo(arrow.from), relativeTo(arrow.to)];
      launchLines.add(...from, 0.15, ...to, 0.95, ARROW_COLOR);
      spot.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      const size = Math.min(ARROW_HEAD * stage.pixelAngle * Math.hypot(...to), spot.length());
      spot.setLength(size);
      for (const side of [1, -1]) {
        const wing: Triple = [
          to[0] - spot.x - side * 0.5 * spot.y,
          to[1] - spot.y + side * 0.5 * spot.x,
          to[2] - spot.z,
        ];
        launchLines.add(...to, 0.95, ...wing, 0.95, ARROW_COLOR);
      }
    }
    drawBalance();
    for (const { text, place: at, opacity } of holeMarks.notes) {
      spot.set(...at);
      if (lens.on.value === 1) lens.see(spot, 0);
      spot.applyMatrix4(stage.eye.matrixWorldInverse);
      if (opacity < 0.5 || spot.z >= 0) continue;
      spot.applyMatrix4(stage.eye.projectionMatrix);
      const x = (spot.x * 0.5 + 0.5) * stage.width + 6;
      notes.push({ text, x, y: (0.5 - spot.y * 0.5) * stage.height });
    }
    launchLines.finish();
  };

  /** True if a rectangle of the page touches the disk of a body that is in front of this one. */
  const covered = (i: number, left: number, top: number, right: number, bottom: number) =>
    marks.some((disk, j) => {
      if (j === i || !disk.inFront || disk.reach < LARGE_DISK) return false;
      if (disk.distance >= (marks[i]?.distance ?? 0)) return false;
      const x = Math.min(Math.max(disk.x, left), right) - disk.x;
      const y = Math.min(Math.max(disk.y, top), bottom) - disk.y;
      return Math.hypot(x, y) < disk.reach;
    });
  const drawLabels = () => {
    labels.begin();
    if (explorer.clean) {
      labels.finish();
      return;
    }
    for (const { text, x, y } of notes) labels.add(text, x, y, 'selected');
    const { focus } = navigator;
    const add = (i: number) => {
      const mark = marks[i];
      if (!mark?.inFront || (i !== focus && mark.visibility < 0.5)) return;
      if (covered(i, mark.x, mark.y, mark.x, mark.y)) return;
      const { kind: sort, added } = bodies[i] ?? {};
      if (sort === 'asteroid' && !added && i !== focus && mark.distance > NEAR_NAMES) return;
      // From far away, only the names of the planets.
      if (bodies[i]?.kind === 'moon' && planetOf(i) !== planetOf(focus)) return;
      const opacity = i === focus ? 1 : mark.visibility * 0.8;
      const text = bodies[i]?.name ?? '';
      // A large body in the center does not need its name on the image.
      const kind = i !== focus ? 'body' : mark.reach > 60 ? 'evident' : 'selected';
      const { x, y, reach: size } = mark;
      const width = 7 * text.length + 8;
      // To the right, or to another side when there is already a name.
      const sides = [
        [x + size + 8, y],
        [x - size - width, y],
        [x - width / 2, y + size + 14],
        [x - width / 2, y - size - 14],
        [x + size + 4, y + size + 16],
        [x + size + 4, y - size - 16],
        [x - size - width, y + size + 16],
        [x - size - width, y - size - 16],
        [x - width / 2, y + size + 30],
        [x - width / 2, y - size - 30],
      ] as const;
      for (const [left, middle] of sides) {
        if (covered(i, left, middle - 9, left + width, middle + 9)) continue;
        if (labels.add(text, left, middle, kind, opacity)) return;
      }
    };
    add(focus);
    for (const i of byImportance) if (i !== focus) add(i);
    labels.finish();
  };

  // ------------------------------------------------------------- first view
  /** Path of the benchmark: the whole system, the Earth and Saturn, each one from far to close. */
  const TOUR = ['sun', 'earth', 'saturn'].map((id) => bodies.findIndex((body) => body.id === id));
  const wanted = parameters.get('focus') ?? (parameters.has('sun') ? 'sun' : '');
  let chosen = wanted === '' ? -1 : bodies.findIndex(({ id }) => id === wanted);
  const number = /^asteroid-(\d+)$/.exec(wanted)?.[1];
  if (previous === null && chosen < 0 && number !== undefined) {
    // Without its name, the page starts with the whole system.
    const names = await world.asteroidNames().catch(() => []);
    const asteroid = names.findIndex((name) => name.startsWith(`${number} `));
    if (asteroid >= 0) chosen = world.follow(asteroid, names[asteroid] ?? '');
  }
  const followTour = (progress: number) => {
    if (chosen >= 0) {
      // With a chosen body, only its close views, where it covers the page.
      const near = Math.sin(Math.PI * progress);
      // In the belt, the others around it are also seen.
      const distance = world.beltIndex(chosen) >= 0 ? 40 * (1.3 / 40) ** near : 2 - 0.92 * near;
      const view = world.viewOf(chosen, distance, 0.4 + progress);
      navigator.jump(chosen, view);
      return;
    }
    const part = Math.min(Math.floor(progress * TOUR.length), TOUR.length - 1);
    const within = progress * TOUR.length - part;
    const index = TOUR[part] ?? 0;
    if (index === 0) {
      navigator.jump(0, {
        azimuth: -1.2 + within,
        elevation: 0.45,
        distance: 60 * (2 / 60) ** within,
      });
    } else {
      navigator.jump(index, world.viewOf(index, 24 * (1.6 / 24) ** within, 0.4 + 1.6 * within));
    }
  };

  /** The address says where the camera is. */
  const placed = ['azimuth', 'elevation', 'distance'].some((name) => parameters.has(name));
  const still = navigator.reducedMotion();
  let course =
    lesson?.course &&
    previous === null &&
    !parameters.has('speed') &&
    !(lesson.introduction && (still || placed))
      ? new Course(lesson.course)
      : null;
  explorer.introducing = course !== null && lesson?.introduction === true;
  let started = previous !== null;
  const startAtBelt = wanted === 'belt' && world.belt.count > 0;
  /** A part of the first view that is written in the page address. */
  const given = (name: string, low: number, high: number, unit = 1) =>
    parameters.has(name) ? numberParameter(parameters, name, 0, low, high) * unit : undefined;
  if (previous === null) {
    // The first view can be written in the page address, with the distance in radii of the body.
    if (chosen >= 0) {
      started = true;
      navigator.jump(
        chosen,
        world.viewOf(
          chosen,
          given('distance', 1, 1e7),
          given('phase', -360, 360, DEGREE),
          given('elevation', -89, 89, DEGREE),
        ),
      );
    }
    if (parameters.get('paused') === '1') world.clock.pause();
  }

  /** An impact that starts with the page, written in its address. */
  let encounter =
    previous === null ? ENCOUNTERS.find(({ id }) => id === parameters.get('encounter')) : undefined;
  /** Asteroids that are added as soon as there is a state. */
  let swarm = previous === null ? lesson?.swarm : undefined;
  /** The Sun becomes a black hole with a disk as soon as there is a state. */
  let collapsing = previous === null && parameters.get('sun') === 'black-hole';
  /** The camera stays in front of an impact also in a benchmark. */
  const watching =
    collapsing || (encounter !== undefined && chosen < 0) || lesson?.course !== undefined;
  if (encounter?.count !== undefined && parameters.has('count')) {
    // A longer rain, as dense as the original one.
    const count = Math.round(
      numberParameter(parameters, 'count', encounter.count, 1, FRAGMENTS.total),
    );
    const spread = ((encounter.spread ?? 0) * count) / encounter.count;
    encounter = { ...encounter, count, spread };
  }
  if (lesson && previous === null) {
    const center = bodies.findIndex(({ id }) => id === lesson.bodies[lesson.focus]?.id);
    const radius = radii[center] ?? 1;
    // An introduction starts far from the first view, and goes to it.
    const { azimuth, elevation, distance } = {
      ...lesson,
      ...(course && lesson.introduction ? lesson.course?.[0] : undefined),
    };
    navigator.jump(center, {
      azimuth: given('azimuth', -360, 360, DEGREE) ?? azimuth * DEGREE,
      elevation: given('elevation', -89, 89, DEGREE) ?? elevation * DEGREE,
      distance: given('distance', 1, 1e7, radius) ?? distance,
    });
    started = true;
  }
  if (encounter && chosen < 0) {
    const target = bodies.findIndex(({ id }) => id === encounter?.target);
    navigator.jump(
      target,
      encounter.closest === undefined
        ? world.viewOf(target, encounter.view)
        : { azimuth: -1.2, elevation: 0.5, distance: encounter.view },
    );
    started = true;
  }

  /** Speed of time after its first impact. */
  let slow: number | undefined;
  /** It starts when the target is gone: something else can be destroyed before it. */
  let next:
    { readonly moments: NonNullable<Encounter['course']>; readonly target: number } | undefined;
  /** For the checks in the browser. */
  let impacts = 0;
  let [mostFragments, mostParticles] = [0, 0];

  const releaseImage = () => {
    window.removeEventListener('keydown', onKeyDown);
    input.dispose();
    labels.dispose();
    spheres.dispose();
    for (const model of starModels.values()) model.dispose();
    noise.dispose();
    orbits.dispose();
    launchLines.dispose();
    holeMarks.dispose();
    holeDisks.dispose();
    lensedDisk.dispose();
    recentPaths.dispose();
    globes.dispose();
    for (const rock of rocks) rock?.dispose();
    belt.dispose();
    impactScene.dispose();
    gas.dispose();
    gravity?.dispose();
    gravityPointer.dispose();
    canvas.removeEventListener('pointerleave', onLeave);
    store.dispose();
    milkyWayMap.dispose();
    lens.dispose();
    stage.dispose();
  };

  return {
    get bodyCount() {
      return bodies.filter(({ id }) => id !== '').length + world.belt.count;
    },
    clock: world.clock,
    explorer,
    get travelling() {
      return navigator.travelling;
    },
    overlay: layer,
    scale: {
      get mode() {
        return world.scale.mode;
      },
      set: (mode) => world.setMode(mode),
    },
    resize(width, height) {
      stage.resize(width, height);
      input.pixelAngle = stage.pixelAngle;
      const high = Math.tan((stage.eye.fov * DEGREE) / 2);
      world.spread = [(high * width) / height, high];
      if (!started) navigator.jump(world.heart, world.overview());
      if (!started && startAtBelt) explorer.jumpToBelt();
      started = true;
    },
    render(frame) {
      input.update(frame.delta);
      if (frame.pathProgress !== null && !watching) followTour(frame.pathProgress);
      explorer.update(frame.delta);
      course?.update(world);
      if (!course || course.finished) explorer.introducing = false;
      world.advance(frame.delta);
      if (swarm && world.state) {
        world.addSwarm(null, swarm).catch((error: unknown) => showProblem(String(error)));
        swarm = undefined;
      }
      if (collapsing && world.state) {
        collapsing = false;
        const { heart } = world;
        world
          .collapse(heart)
          .then(() => world.setDisk(heart, 'bright'))
          .catch((error: unknown) => showProblem(String(error)));
      }
      if (encounter && world.state) {
        if (!parameters.has('speed')) world.simulation.speed = encounter.pace;
        arrange(world, encounter).catch((error: unknown) => showProblem(String(error)));
        slow = encounter.slow;
        const target = bodies.findIndex(({ id }) => id === encounter?.target);
        next = encounter.course && { moments: encounter.course, target };
        encounter = undefined;
      }
      if (slow !== undefined && world.collisions.length > 0) {
        if (!parameters.has('speed')) world.simulation.speed = slow;
        slow = undefined;
      }
      if (next && world.state && !world.exists(next.target)) {
        const { time } = world.simulation.timeline;
        if (!parameters.has('speed')) course = new Course(next.moments, time);
        next = undefined;
      }
      impacts += world.collisions.length;
      mostFragments = Math.max(mostFragments, world.roster.fragments.size);
      mostParticles = Math.max(mostParticles, impactScene.alive);
      layer.dataset['impacts'] = String(impacts);
      layer.dataset['gas'] = String(world.streams.count);
      layer.dataset['disk'] = String(world.disks[0]?.strength ?? 0);
      layer.dataset['fragments'] = String(world.roster.fragments.size);
      layer.dataset['particles'] = String(impactScene.alive);
      pointCamera();
      aim();
      refreshBodies();
      measureBodies(frame.delta);
      store.upload();
      drawBodies(frame.delta);
      drawHoles();
      drawDisks(frame.delta);
      drawRocks();
      drawBelt(frame.delta);
      drawGas();
      drawOrbits(frame.delta);
      drawLaunch();
      drawGravity(frame.delta);
      drawLabels();
      stage.render();
      impactScene.finish();
    },
    takePhysicsTime: () => world.simulation.timeline.physicsTime,
    details: () => ({ impacts, mostFragments, mostParticles }),
    suspend() {
      releaseImage();
      launcher.cancel();
      launcher.dispose();
      return world;
    },
    dispose() {
      releaseImage();
      launcher.dispose();
      world.dispose();
    },
  };
}

/** The solar system as a place to explore. */
export const systemScene: SceneDefinition = { id: 'system', create };
