import {
  ACESFilmicToneMapping,
  BufferGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Frustum,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LineBasicNodeMaterial,
  Line,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  SphereGeometry,
  Vector3,
  type Node,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import {
  Fn,
  attribute,
  cos,
  cross,
  dot,
  float,
  hash,
  interleavedGradientNoise,
  max,
  mix,
  mx_noise_float,
  normalLocal,
  normalWorld,
  pass,
  positionLocal,
  positionWorld,
  screenCoordinate,
  sin,
  smoothstep,
  uniform,
  varying,
  vec3,
} from 'three/tsl';
import { numberParameter } from '../render/options';
import { createRandom } from '../random';
import { createRockGeometry } from '../render/rocks';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { loadMilkyWay, milkyWay, stars } from '../render/sky';
import { CoreConnection, SimulationClient } from '../sim/client';
import { GRAVITY } from '../sim/core';
import { interpolatePositions } from '../sim/interpolate';
import type { SystemDescription } from '../sim/messages';
import { ellipsePoints } from '../sim/orbit';
import { createBelt, describeSystem, planetsOnly } from '../sim/systems';
import type { TimelineView } from '../sim/timeline';

const SHAPES = 8;
/** Triangles grow with the square of the detail. Each level is used above a radius in pixels. */
const LEVELS = [
  { detail: 26, minPixels: 55 },
  { detail: 10, minPixels: 13 },
  { detail: 4, minPixels: 4 },
  { detail: 1, minPixels: 0 },
] as const;
/** Smaller rocks keep this size and become darker instead, so that they do not flicker. */
const MIN_PIXELS = 0.8;
/** Simulated days used to measure the physics alone. */
const MEASURED_DAYS = 400;

/** Color and size on screen, in AU. Sizes are cinematic: every body can be seen. */
const LOOKS: Record<string, { readonly radius: number; readonly color: number }> = {
  mercury: { radius: 0.016, color: 0x9a8f86 },
  venus: { radius: 0.026, color: 0xe3c58c },
  earth: { radius: 0.028, color: 0x4b80d8 },
  mars: { radius: 0.021, color: 0xc7633a },
  jupiter: { radius: 0.17, color: 0xd2ab82 },
  saturn: { radius: 0.14, color: 0xdcc793 },
  uranus: { radius: 0.09, color: 0x9ed4dc },
  neptune: { radius: 0.09, color: 0x4a6fdc },
  pluto: { radius: 0.03, color: 0xb89a80 },
};
const SUN_RADIUS = 0.07;

type Triple = readonly [number, number, number];

/** Instances of one shape at one level of detail. */
interface Batch {
  readonly mesh: Mesh;
  readonly geometry: InstancedBufferGeometry;
  readonly place: InstancedBufferAttribute;
  readonly look: InstancedBufferAttribute;
  count: number;
}

function rotate(v: Node<'vec3'>, axis: Node<'vec3'>, angle: Node<'float'>): Node<'vec3'> {
  const c = cos(angle);
  return v
    .mul(c)
    .add(cross(axis, v).mul(sin(angle)))
    .add(axis.mul(dot(axis, v)).mul(c.oneMinus()));
}

/**
 * Sunlight reflected by a dusty surface without atmosphere (Lommel-Seeliger law). Unlike a matte
 * ball, such a surface does not get darker towards the edge of the disk.
 */
function dustySurface(
  normal: Node<'vec3'>,
  toSun: Node<'vec3'>,
  albedo: Node<'vec3'>,
): Node<'vec3'> {
  const distance = toSun.length().max(1e-3);
  const light = max(dot(normal, toSun.div(distance)), 0).toVar();
  const view = max(dot(normal, positionWorld.normalize().negate()), 0.02);
  const sunlight = float(9).div(distance.mul(distance)).min(14);
  return albedo.mul(light.mul(2).div(light.add(view)).mul(light.sqrt()).mul(sunlight).add(0.012));
}

function createRockMaterial(
  sun: Node<'vec3'>,
  time: Node<'float'>,
  detailed: boolean,
): MeshBasicNodeMaterial {
  const place = attribute<'vec4'>('place', 'vec4');
  const look = attribute<'vec2'>('look', 'vec2');
  const seed = look.x.mul(8).toUint();
  const random = (offset: number) => hash(seed.add(offset));

  const axisZ = random(1).mul(2).sub(1);
  const axisAngle = random(2).mul(2 * Math.PI);
  const axisFlat = axisZ.mul(axisZ).oneMinus().sqrt();
  const axis = vec3(cos(axisAngle).mul(axisFlat), sin(axisAngle).mul(axisFlat), axisZ).toVar();
  const spin = random(3)
    .mul(2 * Math.PI)
    .add(time.mul(random(4).sub(0.5).mul(0.7)))
    .toVar();
  const surfacePoint = varying(positionLocal.add(random(5).mul(40)));
  // Most asteroids are dark and gray (type C). The others are lighter and reddish (type S).
  const stony = smoothstep(0.55, 0.7, random(6));
  const tint = mix(vec3(0.17, 0.165, 0.165), vec3(0.42, 0.32, 0.24), stony);
  const albedo = varying(tint.mul(random(7).mul(0.6).add(0.7)).mul(look.y));
  const rockNormal = varying(rotate(normalLocal, axis, spin));

  const material = new MeshBasicNodeMaterial();
  material.positionNode = rotate(positionLocal, axis, spin).mul(place.w).add(place.xyz);
  material.colorNode = Fn(() => {
    let normal: Node<'vec3'> = rockNormal.normalize();
    let color: Node<'vec3'> = albedo;
    if (detailed) {
      const p = surfacePoint.mul(9).toVar();
      const height = (q: Node<'vec3'>) =>
        mx_noise_float(q).add(mx_noise_float(q.mul(2.7)).mul(0.5));
      const h = height(p).toVar();
      const e = 0.12;
      const slope = vec3(
        height(p.add(vec3(e, 0, 0))).sub(h),
        height(p.add(vec3(0, e, 0))).sub(h),
        height(p.add(vec3(0, 0, e))).sub(h),
      ).div(e);
      normal = normal.sub(slope.sub(normal.mul(dot(slope, normal))).mul(0.32)).normalize();
      color = color.mul(h.mul(0.35).add(1));
    }
    return dustySurface(normal.toVar(), sun.sub(positionWorld), color);
  })();
  return material;
}

/** Physics time for each simulated day without a scene, in milliseconds. */
async function measureAlone(simd: boolean, system: SystemDescription): Promise<number> {
  const core = new CoreConnection();
  try {
    await core.request({ type: 'load', simd }, 'ready');
    const { milliseconds, days } = await core.request(
      { type: 'measure', system, days: MEASURED_DAYS },
      'measured',
    );
    return milliseconds / days;
  } finally {
    core.dispose();
  }
}

async function create({ renderer, options, showProblem }: SceneContext): Promise<SceneInstance> {
  const { parameters } = options;
  const bodies = Math.trunc(numberParameter(parameters, 'bodies', 10_000, 1, 200_000));
  const simd = parameters.get('simd') !== '0';
  /** Simulated days for each second of real time. */
  const speed = numberParameter(parameters, 'speed', 4, 0.01, 1000);
  const system = describeSystem(planetsOnly, createBelt(bodies, options.seed));

  const milkyWayMap = await loadMilkyWay();
  const isolated = options.benchmark ? await measureAlone(simd, system) : null;
  const simulation = await SimulationClient.start({
    system,
    speed,
    simd,
    budget: numberParameter(parameters, 'budget', 8, 0.1, 1000),
    delay: numberParameter(parameters, 'delay', 0, 0, 10_000),
  });
  simulation.onStop = (message) => showProblem(`The simulation stopped. ${message}.`);
  simulation.onError = (error) => showProblem(`The physics failed. ${error.message}.`);
  const { timeline } = simulation;

  // ------------------------------------------------------------------ scene
  // The rendered camera stays at the origin. Everything else is placed relative to the user's
  // camera, whose position keeps double precision.
  const scene = new Scene();
  const eye = new PerspectiveCamera(40, 1, 0.002, 200);
  const user = new PerspectiveCamera(40, 1, 0.002, 200);
  user.up.set(0, 0, 1);
  const pixelAngle = uniform(0.001);
  const time = uniform(0);
  const sun = uniform(new Vector3());

  const direction = varying(positionLocal).normalize().toVar();
  const axisA = cross(direction, vec3(0.31, 0.53, 0.79))
    .normalize()
    .toVar();
  const sky = {
    direction,
    axisA,
    axisB: cross(direction, axisA),
    sizeA: pixelAngle,
    sizeB: pixelAngle,
    pixelAngle,
  };
  scene.backgroundNode = Fn(() => {
    const diffuse = milkyWay(milkyWayMap, sky).toVar();
    const brightness = dot(diffuse, vec3(0.2126, 0.7152, 0.0722));
    return diffuse.mul(0.45).add(stars(sky, brightness));
  })();

  const batches: Batch[][] = [];
  const shapeCapacity = Math.ceil(bodies / SHAPES);
  const materials = LEVELS.map((_, level) => createRockMaterial(sun, time, level < 2));
  for (let shape = 0; shape < SHAPES; shape += 1) {
    batches.push(
      LEVELS.map(({ detail }, level) => {
        const rock = createRockGeometry(shape * 7919 + 13, detail);
        const geometry = new InstancedBufferGeometry();
        geometry.setIndex(rock.getIndex());
        geometry.setAttribute('position', rock.getAttribute('position'));
        geometry.setAttribute('normal', rock.getAttribute('normal'));
        const place = new InstancedBufferAttribute(new Float32Array(shapeCapacity * 4), 4);
        const look = new InstancedBufferAttribute(new Float32Array(shapeCapacity * 2), 2);
        place.setUsage(DynamicDrawUsage);
        look.setUsage(DynamicDrawUsage);
        geometry.setAttribute('place', place);
        geometry.setAttribute('look', look);
        geometry.instanceCount = 0;
        const mesh = new Mesh(geometry, materials[level]);
        mesh.frustumCulled = false;
        scene.add(mesh);
        return { mesh, geometry, place, look, count: 0 };
      }),
    );
  }

  // A few large rocks and many small ones, as in the real belt.
  const random = createRandom(options.seed);
  const radii = Float32Array.from({ length: bodies }, () =>
    Math.min(0.0032 * (1 - random()) ** -0.42, 0.034),
  );

  const sphere = new SphereGeometry(1, 48, 24);
  const sunMaterial = new MeshBasicNodeMaterial();
  sunMaterial.colorNode = vec3(1, 0.86, 0.68).mul(
    dot(normalWorld, positionWorld.normalize().negate()).max(0).mul(0.6).add(0.4).mul(26),
  );
  const [center, ...others] = planetsOnly;
  if (!center) throw new Error('The solar system has no Sun');
  const planets = others.map(({ id }) => {
    const { radius, color } = LOOKS[id] ?? { radius: 0.02, color: 0x888888 };
    const material = new MeshBasicNodeMaterial();
    const albedo = uniform(
      new Vector3(...[16, 8, 0].map((s) => (((color >> s) & 255) / 255) ** 2.2)),
    );
    material.colorNode = dustySurface(normalWorld, sun.sub(positionWorld), albedo);
    const mesh = new Mesh(sphere, material);
    mesh.scale.setScalar(radius);
    scene.add(mesh);
    return mesh;
  });
  const sunMesh = new Mesh(sphere, sunMaterial);
  sunMesh.scale.setScalar(SUN_RADIUS);
  scene.add(sunMesh);

  const guideMaterial = new LineBasicNodeMaterial({ transparent: true, depthWrite: false });
  guideMaterial.colorNode = vec3(0.2, 0.32, 0.6);
  // Guides disappear near the camera, where a line would look artificial.
  guideMaterial.opacityNode = smoothstep(0.5, 6, positionWorld.length()).mul(0.24);
  /** The ellipse of each planet on the first day. */
  const guides = others.flatMap(({ position, velocity, mass }) => {
    const relative = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const points = ellipsePoints(
      relative(position, center.position),
      relative(velocity, center.velocity),
      GRAVITY * (center.mass + mass),
      512,
    );
    if (!points) return [];
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    const guide = new Line(geometry, guideMaterial);
    guide.frustumCulled = false;
    scene.add(guide);
    return [guide];
  });

  // ---------------------------------------------------------------- output
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, eye, { samples: options.quality === 'low' ? 0 : 4 });
  await scenePass.compileAsync(renderer); // Avoids a pause when each shader is first used.
  const image = scenePass.getTextureNode();
  const glow = bloom(image, 0.35, 0.75, 1.2);
  // A little noise hides the steps between the 256 levels of the screen in dark areas.
  const grain = interleavedGradientNoise(screenCoordinate).sub(0.5);
  pipeline.outputNode = image.add(glow).add(grain.mul(0.0006));

  // ---------------------------------------------------------------- camera
  const controls = new OrbitControls(user, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 0.05;
  controls.maxDistance = 45;
  const target = new Vector3();
  /** Fixed path: the whole belt, then a dive between the asteroids. */
  const placeCamera = (progress: number) => {
    const dive = progress * progress * (3 - 2 * progress);
    const angle = -0.9 + progress * 1.5;
    const distance = 8.2 + (2.72 - 8.2) * dive ** 0.6;
    const height = 3.4 * (1 - dive) ** 1.6 + 0.05;
    user.position.set(Math.cos(angle) * distance, Math.sin(angle) * distance, height);
    const ahead = angle + 1.25;
    target
      .set(Math.cos(ahead) * 2.6, Math.sin(ahead) * 2.6, 0)
      .multiplyScalar(dive)
      .multiplyScalar(0.85);
    user.lookAt(target);
  };
  placeCamera(numberParameter(parameters, 'camera', 0.3, 0, 1));
  controls.target.copy(target);
  controls.update();

  const frustum = new Frustum();
  const matrix = new Matrix4();
  const massive = new Float64Array(3 * planetsOnly.length);
  const small = new Float64Array(3 * bodies);
  let viewportHeight = 1;
  let achievedDays = 0;
  let wantedDays = 0;

  /** Interpolates, moves to the camera's frame, removes what is out of view and chooses detail. */
  const placeBodies = (view: TimelineView) => {
    interpolatePositions(view, 'massive', massive);
    interpolatePositions(view, 'small', small);
    const { x: cx, y: cy, z: cz } = user.position;
    const place = (target: Vector3, index: number) =>
      target.set(
        (massive[3 * index] ?? 0) - cx,
        (massive[3 * index + 1] ?? 0) - cy,
        (massive[3 * index + 2] ?? 0) - cz,
      );
    place(sun.value, 0);
    sunMesh.position.copy(sun.value);
    for (const guide of guides) guide.position.copy(sun.value);
    planets.forEach((mesh, i) => place(mesh.position, i + 1));

    for (const levels of batches) for (const batch of levels) batch.count = 0;
    const planes = frustum.planes;
    const pixelsPerRadian = 1 / pixelAngle.value;
    for (let i = 0; i < bodies; i += 1) {
      const x = (small[3 * i] ?? 0) - cx;
      const y = (small[3 * i + 1] ?? 0) - cy;
      const z = (small[3 * i + 2] ?? 0) - cz;
      let radius = radii[i] ?? 0;
      let visible = true;
      for (let p = 0; p < 4 && visible; p += 1) {
        const plane = planes[p];
        if (!plane) break;
        const { normal } = plane;
        visible = normal.x * x + normal.y * y + normal.z * z + plane.constant > -radius * 1.4;
      }
      if (!visible) continue;
      const pixels = (radius / Math.sqrt(x * x + y * y + z * z)) * pixelsPerRadian;
      let brightness = 1;
      if (pixels < MIN_PIXELS) {
        const growth = MIN_PIXELS / pixels;
        radius *= growth;
        brightness = 1 / (growth * growth);
      }
      let level = 0;
      while (level < LEVELS.length - 1 && pixels < (LEVELS[level]?.minPixels ?? 0)) level += 1;
      const batch = batches[i % SHAPES]?.[level];
      if (!batch) continue;
      const slot = batch.count;
      batch.count += 1;
      const place = batch.place.array;
      place[slot * 4] = x;
      place[slot * 4 + 1] = y;
      place[slot * 4 + 2] = z;
      place[slot * 4 + 3] = radius;
      batch.look.array[slot * 2] = i;
      batch.look.array[slot * 2 + 1] = brightness;
    }
    for (const levels of batches) {
      for (const { mesh, geometry, place, look, count } of levels) {
        mesh.visible = count > 0;
        geometry.instanceCount = count;
        if (count === 0) continue;
        place.clearUpdateRanges();
        place.addUpdateRange(0, count * 4);
        place.needsUpdate = true;
        look.clearUpdateRanges();
        look.addUpdateRange(0, count * 2);
        look.needsUpdate = true;
      }
    }
  };

  return {
    bodyCount: bodies + planetsOnly.length,
    resize(width, height) {
      viewportHeight = height * renderer.getPixelRatio();
      user.aspect = eye.aspect = width / height;
      user.updateProjectionMatrix();
      eye.updateProjectionMatrix();
      pixelAngle.value = (2 * Math.tan((eye.fov * Math.PI) / 360)) / viewportHeight;
    },
    render(frame) {
      if (frame.pathProgress === null) controls.update(frame.delta);
      else placeCamera(frame.pathProgress);
      eye.quaternion.copy(user.quaternion);
      eye.updateMatrixWorld();
      frustum.setFromProjectionMatrix(
        matrix.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse),
        renderer.coordinateSystem,
      );
      time.value = frame.time;
      const before = timeline.time;
      timeline.advance(frame.delta);
      achievedDays += timeline.time - before;
      wantedDays += frame.delta * speed;
      const view = timeline.view();
      if (view) placeBodies(view);
      pipeline.render();
    },
    takePhysicsTime: () => timeline.physicsTime,
    details: () => ({
      smallBodies: bodies,
      simd,
      requestedSpeed: speed,
      isolatedTimePerDay: isolated,
      snapshotBuffersCreated: simulation.buffersCreated,
      achievedSpeed: achievedDays / wantedDays,
    }),
    dispose() {
      simulation.dispose();
      controls.dispose();
      pipeline.dispose();
      glow.dispose();
      milkyWayMap.dispose();
      for (const levels of batches) for (const { geometry } of levels) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const { material } of planets) material.dispose();
      sphere.dispose();
      for (const { geometry } of guides) geometry.dispose();
      sunMaterial.dispose();
      guideMaterial.dispose();
    },
  };
}

export const asteroids: SceneDefinition = { id: 'asteroids', create };
