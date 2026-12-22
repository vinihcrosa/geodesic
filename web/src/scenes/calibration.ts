import {
  Color,
  DirectionalLight,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  Scene,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Fn,
  Loop,
  cos,
  float,
  instanceIndex,
  mix,
  positionLocal,
  screenCoordinate,
  sin,
  uniform,
  vec3,
} from 'three/tsl';
import { numberParameter } from '../render/options';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';

const COUNT = 4000;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** A constant, predictable load used to check the measurement tools themselves. */
function create({ renderer, options }: SceneContext): SceneInstance {
  const scene = new Scene();
  scene.background = new Color(0x05060a);
  const load = Math.trunc(numberParameter(options.parameters, 'load', 0, 0, 1e5));
  if (load > 0) {
    // Extra work for each pixel, to behave as a slower graphics card. See tools/check-quality.mjs.
    scene.backgroundNode = Fn(() => {
      const value = screenCoordinate.x.add(screenCoordinate.y).mul(0.01).toVar();
      Loop(load, () => {
        value.assign(sin(value.mul(1.7).add(0.3)).mul(2));
      });
      return vec3(0.02, 0.024, 0.04).add(value.mul(0.002));
    })();
  }
  const camera = new PerspectiveCamera(45, 1, 0.1, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.minDistance = 5;
  controls.maxDistance = 60;

  const time = uniform(0);
  const index = float(instanceIndex);
  const radius = index
    .add(0.5)
    .sqrt()
    .mul(12 / Math.sqrt(COUNT));
  const angle = index.mul(GOLDEN_ANGLE).add(options.seed);
  const wave = sin(radius.mul(1.3).sub(time.mul(1.2)));

  const material = new MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0.1 });
  material.positionNode = positionLocal
    .mul(mix(0.05, 0.17, wave.mul(0.5).add(0.5)))
    .add(vec3(cos(angle).mul(radius), wave.mul(0.7), sin(angle).mul(radius)));
  material.colorNode = mix(
    vec3(0.05, 0.12, 0.45),
    vec3(1.0, 0.5, 0.16),
    wave.mul(0.5).add(0.5).smoothstep(0.1, 0.95),
  );

  const geometry = new IcosahedronGeometry(1, 3);
  const spheres = new InstancedMesh(geometry, material, COUNT);
  spheres.frustumCulled = false;
  const sun = new DirectionalLight(0xfff1dd, 4);
  sun.position.set(4, 5, 2);
  scene.add(spheres, sun, new HemisphereLight(0x4a68b0, 0x05060a, 1));

  const placeCamera = (progress: number) => {
    const turn = progress * Math.PI * 2 + 0.6;
    const distance = 21 - 9 * Math.sin(progress * Math.PI);
    camera.position.set(Math.cos(turn) * distance, distance * 0.42, Math.sin(turn) * distance);
    camera.lookAt(0, 0, 0);
  };
  placeCamera(0);

  return {
    bodyCount: COUNT,
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    render(frame) {
      time.value = frame.time;
      if (frame.pathProgress === null) controls.update(frame.delta);
      else placeCamera(frame.pathProgress);
      renderer.render(scene, camera);
    },
    dispose() {
      controls.dispose();
      spheres.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

export const calibration: SceneDefinition = {
  id: 'calibration',
  create: (context) => Promise.resolve(create(context)),
};
