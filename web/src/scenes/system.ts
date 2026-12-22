import { smooth } from '../smooth';
import { Fn, cross, positionLocal, uniform, varying, vec3 } from 'three/tsl';
import { Vector3, Vector4 } from 'three/webgpu';
import measured from '../data/measured-asteroids.json';
import { BeltScene } from '../render/asteroids/belt';
import { AsteroidMeshes } from '../render/asteroids/meshes';
import { quaternionFromAxes } from '../render/asteroids/turn';
import { Globes } from '../render/bodies/globe';
import { Star, SUN_TEMPERATURE, starlight } from '../render/bodies/star';
import { TextureStore } from '../render/bodies/textures';
import { createNoise } from '../render/noise-cube';
import { numberParameter } from '../render/options';
import { SETTINGS } from '../render/quality';
import { bodyColor } from '../render/palette';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { loadMilkyWay, milkyWay, stars } from '../render/sky';
import { loadStars } from '../render/star-catalog';
import { Stage } from '../render/stage';
import { Labels } from '../render/technical/labels';
import { Spheres } from '../render/technical/markers';
import { Ribbons } from '../render/technical/ribbons';
import { LARGEST_BELT } from '../sim/belt';
import { describeGroup, traceOrbit } from '../sim/orbit-path';
import { BELT, Explorer, SYSTEM } from '../universe/explorer';
import { CameraInput } from '../universe/input';
import { World } from '../universe/world';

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
/** Brightness of the Sun when it is only a point. */
const STAR_POINT = 30;
/** Smallest radius of a body on the page, in pixels. */
const SMALLEST_RADIUS = 2;
/** An orbit appears when its radius on the page is between these values, in pixels. */
const HIDDEN_ORBIT = 14;
const VISIBLE_ORBIT = 40;
/** A click also finds a body this far from it, in pixels. */
const CLICK_DISTANCE = 14;
/** The same for asteroids of the belt, which are many, and the smallest one that a click finds. */
const ASTEROID_CLICK = 6;
const SMALLEST_CLICK = 1;

/** The name of an asteroid is visible up to this distance, in AU. */
const NEAR_NAMES = 0.6;

/** A disk with at least this radius hides the names of what is behind it, in pixels. */
const LARGE_DISK = 8;

/** Place of a body on the page. */
interface Mark {
  x: number;
  y: number;
  /** Radius in pixels. */
  size: number;
  /** Distance to the camera in AU. */
  distance: number;
  inFront: boolean;
  /** From 0, too close to its parent to be told apart, to 1. */
  visibility: number;
}

async function create(context: SceneContext): Promise<SceneInstance> {
  const { renderer, options, previous, showProblem } = context;
  const { parameters } = options;
  const quality = SETTINGS[options.quality];
  const world =
    previous instanceof World
      ? previous
      : await World.start({
          speed: numberParameter(parameters, 'speed', HOUR, 1e-6, 1e5),
          mode: parameters.get('mode') === 'real' ? 'real' : 'cinematic',
          asteroids: Math.round(numberParameter(parameters, 'bodies', ASTEROIDS, 0, LARGEST_BELT)),
          onProblem: showProblem,
        });
  const { bodies, navigator, places, radii } = world;
  const explorer = new Explorer(world);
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
  stage.scene.backgroundNode = Fn(() => {
    const direction = varying(positionLocal).normalize().toVar();
    const axisA = cross(direction, vec3(0.31, 0.53, 0.79))
      .normalize()
      .toVar();
    const pixel = screen.pixelAngle;
    const footprint = { sizeA: pixel, sizeB: pixel, pixelAngle: pixel };
    const sky = { direction, axisA, axisB: cross(direction, axisA), ...footprint };
    return milkyWay(milkyWayMap, sky)
      .mul(GALAXY)
      .add(stars(starCatalog, sky).mul(screen.pointLight).mul(STARS));
  })();
  const spheres = new Spheres(bodies.length, sun);
  const orbits = new Ribbons(bodies.length * 4 * ORBIT_SEGMENTS, 1, screen);
  const temperature = numberParameter(parameters, 'temperature', SUN_TEMPERATURE, 2000, 40_000);
  const sunlight = starlight(temperature);
  const sunBody = new Star(noise, temperature);
  const starColor = uniform(new Vector3(...sunlight));
  let sunAge = 0;
  /** See Star.place. Negative before the first frame. */
  let glare = -1;
  stage.scene.add(spheres.mesh, orbits.mesh, sunBody.surface, sunBody.corona);
  // Uploads happen in the frame loop, which has not started yet.
  const uploads = setInterval(() => store.upload(), 4);
  const globes = await Globes.load(
    bodies.map(({ id, kind }) => (kind === 'star' || kind === 'asteroid' ? null : id)),
    store,
    stage,
    noise,
    quality.segments,
  );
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
      noise,
    });
    stage.scene.add(meshes.group);
    return meshes;
  });
  const belt = new BeltScene(world.belt, {
    edge: quality.asteroidEdge,
    store,
    star: sun,
    starColor,
    noise,
    screen,
  });
  stage.scene.add(belt.group);
  await stage.prepare();

  const layer = document.createElement('div');
  layer.className = 'technical-layer';
  const labels = new Labels(layer);
  const colors = bodies.map(({ id }) => bodyColor(id));

  // ------------------------------------------------------------------ input
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  navigator.reducedMotion = () => motion.matches;

  /** Index of the body under a point of the page, or -1. */
  const pick = (x: number, y: number): number => {
    let best = -1;
    let shortest = CLICK_DISTANCE;
    marks.forEach((mark, i) => {
      if (!mark.inFront || mark.visibility < 0.3) return;
      const distance = Math.max(Math.hypot(mark.x - x, mark.y - y) - mark.size, 0);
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
    let best = -1;
    let shortest = ASTEROID_CLICK;
    for (let i = 0; i < world.belt.count; i += 1) {
      screenPlace.set(
        (positions[3 * i] ?? 0) - stage.camera[0],
        (positions[3 * i + 1] ?? 0) - stage.camera[1],
        (positions[3 * i + 2] ?? 0) - stage.camera[2],
      );
      const size = (beltRadii[i] ?? 0) / screenPlace.length() / stage.pixelAngle;
      if (size < SMALLEST_CLICK && belt.points.marker.value === 0) continue;
      screenPlace.applyMatrix4(stage.eye.matrixWorldInverse);
      if (screenPlace.z >= 0) continue;
      screenPlace.applyMatrix4(stage.eye.projectionMatrix);
      const left = (screenPlace.x * 0.5 + 0.5) * stage.width;
      const top = (0.5 - screenPlace.y * 0.5) * stage.height;
      const distance = Math.max(Math.hypot(left - x, top - y) - size, 0);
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
  const input = new CameraInput(canvas, navigator, {
    onClick(x, y) {
      const index = pick(x, y);
      if (index < 0) visitAsteroidAt(x, y);
      else if (index !== navigator.focus) explorer.visit(index);
    },
    onDoubleClick(x, y) {
      const index = pick(x, y);
      if (index >= 0) explorer.visit(index);
    },
    onMove(x, y) {
      canvas.style.cursor = pick(x, y) >= 0 || pickAsteroid(x, y) >= 0 ? 'pointer' : '';
    },
  });
  const planets = bodies.flatMap(({ kind }, i) =>
    kind === 'moon' || kind === 'asteroid' ? [] : [i],
  );
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea')) {
      return;
    }
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
    if (digit !== undefined) explorer.visit(planets[Number(digit)] ?? 0);
    if (event.code === 'KeyH') explorer.visit(SYSTEM);
    if (event.code === 'KeyB' && explorer.asteroidCount > 0) explorer.visit(BELT);
  };
  window.addEventListener('keydown', onKeyDown);

  // ------------------------------------------------------------------ frame
  const marks: Mark[] = bodies.map(() => ({
    x: 0,
    y: 0,
    size: 0,
    distance: 1,
    inFront: false,
    visibility: 1,
  }));
  const relative = new Float64Array(3 * bodies.length);
  const projected = new Vector3();
  const place = (index: number): [number, number, number] => [
    relative[3 * index] ?? 0,
    relative[3 * index + 1] ?? 0,
    relative[3 * index + 2] ?? 0,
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

  const measureBodies = () => {
    const pixelAngle = stage.pixelAngle;
    marks.forEach((mark, i) => {
      for (let k = 0; k < 3; k += 1) {
        relative[3 * i + k] = (places[3 * i + k] ?? 0) - (stage.camera[k] ?? 0);
      }
      projected.set(...place(i));
      mark.distance = projected.length();
      projected.applyMatrix4(stage.eye.matrixWorldInverse);
      mark.inFront = projected.z < 0;
      projected.applyMatrix4(stage.eye.projectionMatrix);
      mark.x = (projected.x * 0.5 + 0.5) * stage.width;
      mark.y = (0.5 - projected.y * 0.5) * stage.height;
      mark.size = (radii[i] ?? 0) / mark.distance / pixelAngle;
      if (bodies[i]?.id === '') {
        mark.inFront = false;
        return;
      }
      const parent = world.parents[i] ?? -1;
      if (parent < 0) return;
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
  const neighbors = bodies.map(({ kind }, i) => {
    const planet = kind === 'moon' ? (world.parents[i] ?? -1) : i;
    return bodies.flatMap((_, j) =>
      j !== i && j !== 0 && (j === planet || world.parents[j] === planet) ? [j] : [],
    );
  });
  const shadows = bodies.map(() => new Vector4());
  const star = new Vector3();

  const drawBodies = (seconds: number) => {
    star.set(...place(0));
    sun.value.copy(star);
    const realStar = bodies[0]?.radius ?? 0;
    if (!world.clock.paused) sunAge += seconds;
    const { size } = marks[0] ?? { size: 0 };
    const away = navigator.focus === 0 ? 0 : 1;
    glare = glare < 0 ? away : glare + (away - glare) * (1 - Math.exp(-1.5 * seconds));
    sunBody.place(place(0), radii[0] ?? 0, world.rotation.axes, size, sunAge, glare);
    spheres.begin();
    marks.forEach((mark, i) => {
      shadows[i]?.set(...place(i), radii[i] ?? 0);
      if (bodies[i]?.id === '') return;
      const globe = globes.all[i];
      if (globe) globe.mesh.visible = mark.size > 0.4;
      // In cinematic mode, the belt already draws all its asteroids as points.
      if (world.beltIndex(i) >= 0 && world.scale.mode === 'cinematic') return;
      const smallest = SMALLEST_RADIUS * mark.visibility * stage.pixelAngle * mark.distance;
      // A point of light where the real size is too small to be seen.
      const point = 1 - smooth(0.8, 1.6, mark.size / SMALLEST_RADIUS);
      if (point > 0 && (mark.visibility > 0 || mark.size > 0.5)) {
        const [r, g, b] = colors[i] ?? [1, 1, 1];
        const light = i === 0 ? STAR_POINT : point;
        spheres.add(...place(i), smallest, [r * light, g * light, b * light], 1);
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
      globe.place(place(i), world.rotation.axes, 9 * i, lengths, mark.size);
      const starDistance = Math.hypot(
        ...[0, 1, 2].map((k) => (places[3 * i + k] ?? 0) - (places[k] ?? 0)),
      );
      globe.illuminate({
        star,
        color: sunlight,
        starSize: realStar / starDistance,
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

  const drawBelt = (seconds: number) => {
    if (!world.state) return;
    belt.aim(stage.eye, renderer.coordinateSystem);
    belt.points.boost.value = world.scale.mode === 'real' ? 0 : SMALLEST_ASTEROID;
    belt.points.marker.value = world.scale.mode === 'real' && world.marked ? MARKER : 0;
    belt.update({
      positions: world.beltPositions,
      radii: world.beltRadii,
      camera: stage.camera,
      pixelAngle: stage.screen.pixelAngle.value,
      time: world.simulation.timeline.time,
      seconds,
    });
  };

  const drawOrbits = () => {
    orbits.begin();
    orbits.mesh.visible = !explorer.clean;
    if (explorer.clean) return;
    // Next to a body, the lines would only cross the view.
    const close = 1 - smooth(70, 190, marks[navigator.focus]?.size ?? 0);
    const { state, parents } = world;
    marks.forEach((mark, i) => {
      const parent = parents[i] ?? -1;
      if (!state || parent < 0 || mark.visibility === 0) return;
      // Their orbits cross those of the planets, so only the chosen one is drawn.
      if (bodies[i]?.kind === 'asteroid' && i !== navigator.focus) return;
      const [x, y, z] = place(parent);
      const color = colors[i] ?? [1, 1, 1];
      // The line ends where the body fills the view.
      const opacity = 0.4 * close * mark.visibility * (1 - smooth(40, 200, mark.size));
      if (opacity === 0) return;
      let drawing = false;
      let [lastX, lastY, lastZ, lastOpacity] = [0, 0, 0, 0];
      const orbit = describeGroup((j) => world.read(state, j), parents, world.positions, i);
      traceOrbit(
        orbit,
        ORBIT_SEGMENTS,
        (rx, ry, rz, turn) => {
          const factor = world.scale.spread(i, Math.sqrt(rx * rx + ry * ry + rz * rz));
          // Brighter behind the body, which shows the direction of the motion.
          const trail = turn > 0 ? 0.25 : 0.25 + 0.75 * (1 + turn / Math.PI) ** 2;
          const nextX = x + rx * factor;
          const nextY = y + ry * factor;
          const nextZ = z + rz * factor;
          const next = opacity * trail;
          if (drawing)
            orbits.add(lastX, lastY, lastZ, lastOpacity, nextX, nextY, nextZ, next, color);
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
  };

  /** Order of importance of the names: planets, from the largest one, and then moons. */
  const byImportance = bodies
    .map(({ kind, mass }, i) => ({
      i,
      value: mass + (kind === 'moon' || kind === 'asteroid' ? 0 : 1),
    }))
    .sort((a, b) => b.value - a.value)
    .map(({ i }) => i);
  /** True if a rectangle of the page touches the disk of a body that is in front of this one. */
  const covered = (i: number, left: number, top: number, right: number, bottom: number) =>
    marks.some((disk, j) => {
      if (j === i || !disk.inFront || disk.size < LARGE_DISK) return false;
      if (disk.distance >= (marks[i]?.distance ?? 0)) return false;
      const x = Math.min(Math.max(disk.x, left), right) - disk.x;
      const y = Math.min(Math.max(disk.y, top), bottom) - disk.y;
      return Math.hypot(x, y) < disk.size;
    });
  const drawLabels = () => {
    labels.begin();
    if (explorer.clean) {
      labels.finish();
      return;
    }
    const { focus } = navigator;
    const add = (i: number) => {
      const mark = marks[i];
      if (!mark?.inFront || (i !== focus && mark.visibility < 0.5)) return;
      if (covered(i, mark.x, mark.y, mark.x, mark.y)) return;
      if (bodies[i]?.kind === 'asteroid' && i !== focus && mark.distance > NEAR_NAMES) return;
      // From far away, only the names of the planets.
      if (bodies[i]?.kind === 'moon' && planetOf(i) !== planetOf(focus)) return;
      const opacity = i === focus ? 1 : mark.visibility * 0.8;
      const text = bodies[i]?.name ?? '';
      // A large body in the center does not need its name on the image.
      const kind = i !== focus ? 'body' : mark.size > 60 ? 'evident' : 'selected';
      const { x, y, size } = mark;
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
  const wanted = parameters.get('focus') ?? '';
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

  let started = previous !== null;
  const startAtBelt = wanted === 'belt' && world.belt.count > 0;
  if (previous === null) {
    // The first view can be written in the page address, with the distance in radii of the body.
    if (chosen >= 0) {
      started = true;
      const given = (name: string, low: number, high: number, unit = 1) =>
        parameters.has(name) ? numberParameter(parameters, name, 0, low, high) * unit : undefined;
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

  const releaseImage = () => {
    window.removeEventListener('keydown', onKeyDown);
    input.dispose();
    labels.dispose();
    spheres.dispose();
    sunBody.dispose();
    noise.dispose();
    orbits.dispose();
    globes.dispose();
    for (const rock of rocks) rock?.dispose();
    belt.dispose();
    store.dispose();
    milkyWayMap.dispose();
    stage.dispose();
  };

  return {
    bodyCount: bodies.filter(({ id }) => id !== '').length + world.belt.count,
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
      if (!started) navigator.jump(0, world.overview());
      if (!started && startAtBelt) explorer.jumpToBelt();
      started = true;
    },
    render(frame) {
      input.update(frame.delta);
      if (frame.pathProgress !== null) followTour(frame.pathProgress);
      explorer.update(frame.delta);
      world.advance(frame.delta);
      pointCamera();
      measureBodies();
      store.upload();
      drawBodies(frame.delta);
      drawRocks();
      drawBelt(frame.delta);
      drawOrbits();
      drawLabels();
      stage.render();
    },
    takePhysicsTime: () => world.simulation.timeline.physicsTime,
    suspend() {
      releaseImage();
      return world;
    },
    dispose() {
      releaseImage();
      world.dispose();
    },
  };
}

/** The solar system as a place to explore. */
export const systemScene: SceneDefinition = { id: 'system', create };
