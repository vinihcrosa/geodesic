import {
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Node,
} from 'three/webgpu';
import {
  Fn,
  abs,
  dot,
  fract,
  max,
  normalWorld,
  positionLocal,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import { numberParameter } from '../render/options';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { Stage } from '../render/stage';

const KILOMETER = 1 / 149_597_870.7;

/** Bodies of very different sizes, one behind another. Sizes and places in kilometers. */
const BODIES = [
  // A small moon in front, with the camera 100 km from its surface.
  { radius: 50, place: [124, 68, -50], color: [0.75, 0.72, 0.68] },
  // Two moons that almost touch: 2 km separate them, seen from 40,000 km.
  { radius: 1500, place: [40_000, -9000, 6500], color: [0.8, 0.5, 0.25] },
  { radius: 1500, place: [42_300, -10_350, 5150], color: [0.25, 0.45, 0.8] },
  // A planet with rings, and one of its moons, which passes through the plane of the rings.
  { radius: 60_000, place: [900_000, -120_000, -60_000], color: [0.85, 0.7, 0.45] },
  { radius: 12_000, place: [838_000, -178_000, -94_000], color: [0.7, 0.75, 0.9] },
  // Two giants, 4 AU further away. The smaller one is in front, by 0.005% of the distance.
  { radius: 1.6e7, place: [6e8, 2e7, 9.5e7], color: [0.7, 0.3, 0.2] },
  { radius: 6e6, place: [5.8396e8, 1.4e7, 9.6e7], color: [0.9, 0.85, 0.7] },
] as const;
const RINGED = 3;

/**
 * Checks the rendering base. The whole group can be moved anywhere in the solar system with
 * `offset`, in AU, and the image must stay the same. See tools/check-scales.mjs.
 */
async function create({ renderer, options }: SceneContext): Promise<SceneInstance> {
  const { parameters } = options;
  const stage = new Stage(renderer, 4);
  const offset = numberParameter(parameters, 'offset', 30, 0, 1000);
  /** Moves the camera with everything else, as in an orbit at 5 km/s, 10,000 times faster. */
  const moving = parameters.get('moving') === '1';
  const sun = uniform(new Vector3(-1, -0.8, 0.5).normalize());
  const stop: (() => void)[] = [];

  const createMaterial = (color: readonly [number, number, number]) => {
    const material = new MeshBasicNodeMaterial();
    material.colorNode = Fn(() => {
      // Lines of latitude and longitude show any movement of the surface.
      const p = positionLocal.normalize().toVar();
      const line = (v: Node<'float'>) => smoothstep(0.42, 0.48, abs(fract(v.mul(12)).sub(0.5)));
      const marks = max(line(p.z), line(p.x.mul(p.y).mul(2)));
      const light = dot(normalWorld, sun).max(0).add(0.02);
      return vec3(...color)
        .mul(light)
        .mul(marks.mul(0.6).oneMinus())
        .mul(1.3);
    })();
    return material;
  };

  const sphere = new SphereGeometry(1, 192, 96);
  const meshes = BODIES.map(({ radius, color }) => {
    const mesh = new Mesh(sphere, createMaterial(color));
    mesh.scale.setScalar(radius * KILOMETER);
    mesh.frustumCulled = false;
    stage.scene.add(mesh);
    stop.push(() => mesh.material.dispose());
    return mesh;
  });

  const ringGeometry = new RingGeometry(1.25, 2.27, 256, 1);
  const ringMaterial = new MeshBasicNodeMaterial({ side: DoubleSide });
  ringMaterial.colorNode = Fn(() => {
    const radius = positionLocal.length();
    return vec3(0.75, 0.68, 0.55).mul(
      smoothstep(-0.2, 0.2, radius.mul(60).sin()).mul(0.6).add(0.3),
    );
  })();
  const ring = new Mesh(ringGeometry, ringMaterial);
  ring.scale.setScalar(60_000 * KILOMETER);
  ring.rotation.set(1.25, 0.25, 0);
  ring.frustumCulled = false;
  stage.scene.add(ring);
  stage.scene.backgroundNode = positionWorld
    .normalize()
    .z.mul(0.01)
    .add(0.012)
    .mul(vec3(0.6, 0.8, 1));

  await stage.prepare();

  const eye = stage.eye;
  eye.up.set(0, 0, 1);
  eye.lookAt(1, 0, 0);

  return {
    bodyCount: BODIES.length,
    resize: (width, height) => stage.resize(width, height),
    render(frame) {
      const time = frame.pathProgress ?? (moving ? frame.time : 0);
      // Values without a short binary form, so that any loss of precision appears.
      const travelled = time * 50_000 * KILOMETER;
      const group = [
        offset * 0.6180339887498949,
        offset * -0.7861513777574233 + travelled,
        offset * 0.0123456789012345,
      ] as const;
      stage.camera[0] = group[0];
      stage.camera[1] = group[1];
      stage.camera[2] = group[2];
      BODIES.forEach(({ place }, i) => {
        const mesh = meshes[i];
        if (!mesh) return;
        const [x, y, z] = place;
        stage.place(
          mesh,
          group[0] + x * KILOMETER,
          group[1] + y * KILOMETER,
          group[2] + z * KILOMETER,
        );
        if (i === RINGED) ring.position.copy(mesh.position);
      });
      stage.setNearest(100 * KILOMETER);
      eye.updateMatrixWorld();
      stage.render();
    },
    dispose() {
      stage.dispose();
      sphere.dispose();
      ringGeometry.dispose();
      ringMaterial.dispose();
      for (const release of stop) release();
    },
  };
}

export const scales: SceneDefinition = { id: 'scales', create };
