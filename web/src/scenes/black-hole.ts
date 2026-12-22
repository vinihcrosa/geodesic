import {
  ACESFilmicToneMapping,
  LinearSRGBColorSpace,
  NoToneMapping,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  Vector3,
  type Node,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import {
  Fn,
  dot,
  floor,
  interleavedGradientNoise,
  pass,
  positionLocal,
  screenCoordinate,
  select,
  uniform,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import {
  DISK_INNER_RADIUS,
  DISK_OUTER_RADIUS,
  blackHole,
  createLightTextures,
} from '../render/black-hole/shader';
import { createNoiseTexture } from '../render/noise';
import { numberParameter } from '../render/options';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { loadMilkyWay, milkyWay, pointLight, stars, type SkyFootprint } from '../render/sky';
import { loadStars } from '../render/star-catalog';

/** Exact values written in the image, read by tools/check-black-hole.mjs. */
const CHECK_VIEWS = ['escape', 'first', 'second'] as const;

/** Simulated time for each second: light crosses this many Schwarzschild radii. */
const TIME_SCALE = 7;

/** Writes a value from 0 to `range` in the 24 bits of the red, green and blue channels. */
function encode(value: Node<'float'>, range: number): Node<'vec4'> {
  const steps = value.div(range).clamp(0, 1).mul(16777215).toVar();
  const high = floor(steps.div(65536)).toVar();
  const rest = steps.sub(high.mul(65536)).toVar();
  const middle = floor(rest.div(256)).toVar();
  return vec4(vec3(high, middle, floor(rest.sub(middle.mul(256)))).div(255), 1);
}

async function create({ renderer, options }: SceneContext): Promise<SceneInstance> {
  const { parameters } = options;
  const check = CHECK_VIEWS.find((name) => name === parameters.get('check')) ?? null;
  const [milkyWayMap, starCatalog] = await Promise.all([loadMilkyWay(), loadStars()]);
  const noise = createNoiseTexture(options.seed);
  const tables = createLightTextures();

  const scene = new Scene();
  // The rendered camera only turns. The position of the user goes to the shader.
  const fov = numberParameter(parameters, 'fov', 50, 5, 120);
  const eye = new PerspectiveCamera(fov, 1, 0.1, 10);
  const user = new PerspectiveCamera(fov, 1, 0.1, 10);
  user.up.set(0, 0, 1);

  const position = uniform(new Vector3(0, -20, 2));
  const centerPixelAngle = uniform(0.001);
  const forward = uniform(new Vector3(0, 1, 0));
  const starLight = uniform(1);
  const time = uniform(0);
  const showDisk = uniform(parameters.get('disk') === '0' ? 0 : 1);
  const relativity = uniform(parameters.get('relativity') === '0' ? 0 : 1);
  const temperature = uniform(numberParameter(parameters, 'temperature', 4300, 1000, 30_000));

  const sky = (footprint: SkyFootprint) =>
    milkyWay(milkyWayMap, footprint)
      .mul(2.2)
      .add(stars(starCatalog, footprint).mul(starLight))
      .toVar();

  scene.backgroundNode = Fn(() => {
    const direction = varying(positionLocal).normalize().toVar();
    // Pixels away from the center of a flat screen cover smaller angles.
    const cosine = dot(direction, forward);
    const output = blackHole({
      tables,
      disk: { temperature, relativity, time, noise, brightness: uniform(2.2) },
      camera: position,
      direction,
      pixelAngle: centerPixelAngle.mul(cosine.pow(1.5)).toVar(),
      showDisk,
      sky,
    });
    switch (check) {
      case 'escape':
        return encode(select(output.escapeAngle.lessThan(0), 0, output.escapeAngle), 32);
      case 'first':
        return encode(select(output.first.coverage.lessThan(0.999), 0, output.first.u), 1);
      case 'second':
        return encode(select(output.second.coverage.lessThan(0.999), 0, output.second.u), 1);
      default:
        return vec4(output.color.min(4000), 1);
    }
  })();

  const pipeline = new RenderPipeline(renderer);
  const scenePass = pass(scene, eye, { samples: 0 });
  await scenePass.compileAsync(renderer);
  const image = scenePass.getTextureNode();
  const glow = bloom(image, 0.11, 0.7, 1);
  if (check) {
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = LinearSRGBColorSpace;
    // Half-precision targets keep every value from 0 to 255 divided by 255.
    pipeline.outputNode = floor(image.mul(255).add(0.5)).div(255);
  } else {
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = numberParameter(parameters, 'exposure', 0.8, 0.01, 100);
    const grain = interleavedGradientNoise(screenCoordinate).sub(0.5).mul(0.0006);
    pipeline.outputNode = image.add(glow).add(grain);
  }

  const controls = new OrbitControls(user, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 1.8;
  controls.maxDistance = 80;
  controls.zoomSpeed = 0.6;

  const placeCamera = (distance: number, elevation: number, azimuth: number) => {
    const flat = Math.cos(elevation) * distance;
    user.position.set(
      Math.cos(azimuth) * flat,
      Math.sin(azimuth) * flat,
      Math.sin(elevation) * distance,
    );
    user.lookAt(0, 0, 0);
  };
  const degrees = Math.PI / 180;
  /** Fixed path: a turn around the black hole, from above to almost the plane of the disk. */
  const followPath = (progress: number) => {
    const wave = 0.5 - 0.5 * Math.cos(progress * 2 * Math.PI);
    placeCamera(30 - 21 * wave, (38 - 34 * wave) * degrees, (-70 + 360 * progress) * degrees);
  };
  placeCamera(
    numberParameter(parameters, 'distance', 21, 1.2, 1000),
    numberParameter(parameters, 'elevation', 7, -89.9, 89.9) * degrees,
    numberParameter(parameters, 'azimuth', -60, -360, 360) * degrees,
  );
  controls.update();
  const fixedTime = parameters.has('time') ? numberParameter(parameters, 'time', 0, 0, 1e5) : null;

  return {
    bodyCount: 1,
    toggles: [
      { label: 'Disk', on: showDisk.value === 1, set: (on) => (showDisk.value = on ? 1 : 0) },
      {
        label: 'Doppler and redshift',
        on: relativity.value === 1,
        set: (on) => (relativity.value = on ? 1 : 0),
      },
    ],
    resize(width, height) {
      user.aspect = eye.aspect = width / height;
      user.updateProjectionMatrix();
      eye.updateProjectionMatrix();
      const pixels = height * renderer.getPixelRatio();
      starLight.value = pointLight(renderer);
      centerPixelAngle.value = (2 * Math.tan((fov * Math.PI) / 360)) / pixels;
    },
    render(frame) {
      if (frame.pathProgress === null) controls.update(frame.delta);
      else followPath(frame.pathProgress);
      eye.quaternion.copy(user.quaternion);
      eye.updateMatrixWorld();
      eye.getWorldDirection(forward.value);
      position.value.copy(user.position);
      time.value = fixedTime ?? 500 + frame.time * TIME_SCALE;
      pipeline.render();
    },
    details: () => ({ diskRadii: [DISK_INNER_RADIUS, DISK_OUTER_RADIUS] }),
    dispose() {
      controls.dispose();
      pipeline.dispose();
      glow.dispose();
      milkyWayMap.dispose();
      noise.dispose();
      tables.deflection.dispose();
      tables.inverseRadius.dispose();
    },
  };
}

export const blackHoleScene: SceneDefinition = { id: 'black-hole', create };
