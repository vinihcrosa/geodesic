import {
  DataTexture,
  FloatType,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  NodeMaterial,
  QuadMesh,
  RGBAFormat,
  RenderTarget,
  Vector3,
  type BufferGeometry,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import { Fn, int, ivec2, screenCoordinate, textureLoad, uniform, vec3, vec4 } from 'three/tsl';
import { createRandom } from '../random';
import { AsteroidPoints } from '../render/asteroids/points';
import { CRITICAL_IMPACT_PARAMETER, traceRay } from '../render/black-hole/geodesic';
import { createBackdrop } from '../render/lens/backdrop';
import { LensedDisk } from '../render/lens/disk';
import { Lens } from '../render/lens/lens';
import { Sight, aimedSphere, geometryFor } from '../render/lens/sight';
import { createNoise } from '../render/noise-cube';
import type { SceneContext, SceneDefinition, SceneInstance } from '../render/scene';
import { Stage } from '../render/stage';
import { GasScene } from '../render/stream/gas';
import { findNeighbors } from '../render/stream/shape';
import type { Disk } from '../universe/accretion';

/** Places of each measurement. WebGPU reads rows of images whose size is a multiple of this. */
const POINTS = 1024;
/** Distances of the camera, in radii of the horizon. */
const DISTANCES = [1.8, 3, 6, 20, 150, 3000];
/** Angle covered by a pixel of a page of 1,080 lines, with the field of view of the application. */
const PIXEL = (2 * Math.tan((20 * Math.PI) / 180)) / 1080;

/** Small things in the images that have many of them. */
const CLOUD = 1500;

/** A disk that the camera sees from 30° above its plane. */
const DISK: Disk = {
  hole: 0,
  mass: 1e-3,
  fed: false,
  holeMass: 1,
  inner: 3,
  radius: 10,
  axis: [-0.5, 0, Math.sqrt(0.75)],
  rate: 1,
  luminosity: 1,
  strength: 1,
  temperature: 6000,
};

/** Axis of a disk, for the energy of its light. */
const AXIS = [0.48, 0.64, 0.6] as const;

export interface LightCheck {
  readonly distance: number;
  /** Largest differences with a direct integration of the paths, in pixels of 1,080 lines. */
  readonly sky: number;
  readonly main: number;
  readonly second: number;
  /** The same for what is closer to the camera than a tenth of its distance to the hole. */
  readonly close: number;
  /** The same for distances to the hole of what a pixel sees, as a part of them. */
  readonly radius: number;
  /** The same for the energy of the light of gas that turns around the hole. */
  readonly energy: number;
  /** The same for the size of something small in both images, compared with the one without gravity. */
  readonly size: number;
  readonly paths: number;
  readonly points: number;
}

/** Runs the shaders of the application over a list of directions or places, and reads the numbers. */
class LightReader {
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
  private readonly quad = new QuadMesh(new NodeMaterial());
  private readonly renderer: WebGPURenderer;
  /** From a direction and an angle around the hole: the sky, and the inverse of the distance there. */
  private readonly ray: NodeMaterial;
  /** From a place: where each image of it is seen. */
  private readonly images: readonly [NodeMaterial, NodeMaterial];
  /** The same, and how much larger something small is there. */
  private readonly sizes: readonly [NodeMaterial, NodeMaterial];

  constructor(renderer: WebGPURenderer, lens: Lens) {
    this.renderer = renderer;
    const data = textureLoad(this.input, ivec2(int(screenCoordinate.x), 0));
    const material = (output: Node<'vec4'>) => {
      const result = new NodeMaterial();
      result.fragmentNode = output;
      return result;
    };
    const ray = lens.ray(data.xyz);
    const sky = ray.turn.mul(2).sub(ray.start);
    const inverse = lens.inverseRadius(ray, data.w).toVar();
    const radii = inverse.max(1e-3).reciprocal();
    const shift = lens.gasShift(ray, vec3(...AXIS), radii, radii);
    this.ray = material(Fn(() => vec4(sky, ray.escapes, inverse, shift))());
    this.images = [
      material(Fn(() => vec4(lens.follow(data.xyz, 0).place, 1))()),
      material(Fn(() => vec4(lens.follow(data.xyz, 1).place, 1))()),
    ];
    const size = (image: 0 | 1) =>
      material(
        Fn(() => {
          const light = lens.follow(data.xyz, image);
          const { around, across } = lens.sizeOf(light);
          return vec4(light.eta, around, across, 1);
        })(),
      );
    this.sizes = [size(0), size(1)];
  }

  rays(points: readonly (readonly number[])[]) {
    return this.run(this.ray, points);
  }

  follow(points: readonly (readonly number[])[], image: 0 | 1) {
    return this.run(this.images[image], points);
  }

  measure(points: readonly (readonly number[])[], image: 0 | 1) {
    return this.run(this.sizes[image], points);
  }

  private async run(material: NodeMaterial, points: readonly (readonly number[])[]) {
    const { renderer, input, output } = this;
    const { data } = input.image;
    if (!data) throw new Error('The places have no memory');
    points.forEach((point, i) => {
      data.set(point, 4 * i);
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
    this.ray.dispose();
    for (const material of [...this.images, ...this.sizes]) material.dispose();
  }
}

/** Compares what the graphics card calculates with paths that are integrated step by step. */
async function compare(reader: LightReader, lens: Lens, renderer: WebGPURenderer) {
  const checks: LightCheck[] = [];
  for (const distance of DISTANCES) {
    lens.place([distance, 0, 0], 1);
    lens.update(renderer);
    const { edge } = lens.paths;
    const worst = { sky: 0, main: 0, second: 0, close: 0, radius: 0, energy: 0, size: 0 };
    const directions: number[][] = [];
    // A regular sequence that covers both axes (Roberts, 2018), with more light next to the edge.
    const spread = (i: number, step: number) => (i * step) % 1;
    for (let i = 1; i <= 160; i += 1) {
      const eta = edge + 1e-4 + (Math.PI - 0.02 - edge) * spread(i, 0.7548776662) ** 3;
      const phi = 0.2 + 2.8 * spread(i, 0.5698402909);
      directions.push([Math.cos(eta), Math.sin(eta), 0, phi]);
    }
    const seen = await reader.rays(directions);
    directions.forEach(([x = 0, y = 0, , phi = 0], i) => {
      const eta = Math.atan2(y, x);
      const traced = traceRay(distance, Math.PI - eta, phi, 5e-4);
      // Next to the edge a pixel covers a large part of the sky, so this is measured in the image.
      const next = traceRay(distance, Math.PI - eta - 1e-6, phi, 5e-4).escapeAngle ?? NaN;
      const stretch = Math.max(Math.abs(next - (traced.escapeAngle ?? NaN)) / 1e-6, 1);
      const sky = Math.abs((seen[4 * i] ?? 0) - (traced.escapeAngle ?? NaN)) / stretch;
      worst.sky = Math.max(worst.sky, sky / PIXEL);
      const u = traced.crossings[0] ?? 0;
      if (u > 0.01 && u < 0.33) {
        // Formula of Luminet (1979), with the impact parameter of the light around the axis. The
        // hole is ahead, on +x, so gas on the side of +y that turns around +z comes closer.
        const impact = (distance * Math.sin(eta)) / Math.sqrt(1 - 1 / distance);
        const turn = Math.sqrt(0.5 * u ** 3) * impact * AXIS[2];
        const energy = Math.sqrt((1 - 1.5 * u) / (1 - 1 / distance)) / (1 - turn);
        worst.energy = Math.max(worst.energy, Math.abs((seen[4 * i + 3] ?? 0) / energy - 1));
      }
      if (u > 0.01) worst.radius = Math.max(worst.radius, Math.abs((seen[4 * i + 2] ?? 0) / u - 1));
    });

    // Bodies at some distances and angles around the hole.
    const places = Array.from({ length: 120 }, (_, i) => {
      const far = 3 + 0.9 * Math.max(distance, 12) * spread(i + 1, 0.7548776662) ** 2;
      const phi = 0.15 + (Math.PI - 0.16) * spread(i + 1, 0.5698402909);
      return { far, phi };
    });
    // Others are around the camera, up to half of the way to the hole.
    for (let i = 1; i <= 60 && distance >= 6; i += 1) {
      const near = distance * (0.03 + 0.5 * spread(i, 0.7548776662));
      const turn = 0.1 + 2.9 * spread(i, 0.5698402909);
      const [x, y] = [distance - near * Math.cos(turn), near * Math.sin(turn)];
      places.push({ far: Math.hypot(x, y), phi: Math.atan2(y, x) });
    }
    const points = places.map(({ far, phi }) => [
      distance - far * Math.cos(phi),
      far * Math.sin(phi),
      0,
      0,
    ]);
    for (const image of [0, 1] as const) {
      const found = await reader.follow(points, image);
      const sizes = await reader.measure(points, image);
      places.forEach(({ far, phi }, i) => {
        const [x, y] = [found[4 * i] ?? 0, found[4 * i + 1] ?? 0];
        const eta = Math.atan2(Math.abs(y), x);
        const around = image === 0 ? phi : 2 * Math.PI - phi;
        // The light that arrives from there has to cross the place of the body.
        const at = (angle: number, turn = around) => {
          const { crossings } = traceRay(distance, Math.PI - angle, turn % Math.PI, 5e-4);
          return crossings[Math.floor(turn / Math.PI)] ?? 0;
        };
        const step = 1e-5;
        const slope = (at(eta + step) - at(eta)) / step;
        const error = Math.abs((at(eta) - 1 / far) / slope) / PIXEL;
        const near = Math.hypot(distance - far * Math.cos(phi), far * Math.sin(phi));
        const name = image === 1 ? 'second' : near < 0.1 * distance ? 'close' : 'main';
        // Light that never crosses that angle has no slope: count it as an error.
        worst[name] = Math.max(worst[name], Number.isFinite(error) ? error : 1e3);
        // How fast the angle in the image changes when the body moves, in any direction.
        const turned = (at(eta, around + 1e-4) - at(eta, around - 1e-4)) / 2e-4;
        const outwards = Math.sqrt(1 - 1 / far) / far ** 2;
        const across = (near * Math.hypot(outwards, turned / far)) / Math.abs(slope);
        const wide = (near * Math.sin(eta)) / (far * Math.sin(phi));
        const [a, b] = [Math.abs(sizes[4 * i + 1] ?? 0), sizes[4 * i + 2] ?? 0];
        worst.size = Math.max(worst.size, Math.abs(a / wide - 1), Math.abs(b - across));
      });
    }
    checks.push({ distance, ...worst, paths: directions.length, points: places.length });
  }
  return checks;
}

/**
 * Compares the light paths of the application with a direct integration, and then shows the shadow in
 * front of a bright sky. `data-distance` of the element moves the camera, and `data-body` shows a
 * bright sphere in a dark sky: its place from the hole and its radius, in radii of the horizon.
 * `data-rock` does the same with an asteroid, and `data-cloud` and `data-stream`, which are 'behind'
 * or 'front', show many of them and a stream of gas. `data-disk` adds a disk around the hole.
 */
async function create({ renderer }: SceneContext): Promise<SceneInstance> {
  const stage = new Stage(renderer, 4);
  const lens = new Lens();
  const sky = uniform(0.4);
  stage.scene.backgroundNode = createBackdrop(lens, stage.screen.pixelAngle, () => vec3(sky));
  const sight = new Sight(lens);
  const grids = aimedSphere(192, 96);
  const material = new MeshBasicNodeMaterial();
  const layer = sight.sphere();
  material.vertexNode = layer.vertex;
  material.colorNode = Fn(() => {
    layer.hideWrong();
    return vec3(0.4);
  })();
  const ball = new Mesh<BufferGeometry, MeshBasicNodeMaterial>(grids[0], material);
  ball.matrixAutoUpdate = false;
  ball.frustumCulled = false;
  stage.scene.add(ball);
  const placeBall = (distance: number, text: string | undefined) => {
    ball.visible = text !== undefined;
    sky.value = text === undefined ? 0.4 : 0;
    if (text === undefined) return;
    const [x = 0, y = 0, z = 0, size = 1] = text.split(',').map(Number);
    ball.matrix = new Matrix4().makeScale(size, size, size).setPosition(distance + x, y, z);
    ball.matrixWorldNeedsUpdate = true;
    const images = sight.aim(ball.matrix, size, stage.pixelAngle);
    ball.geometry = geometryFor(images, grids[0], grids);
  };
  // Something small: one asteroid, or many of them, or gas, behind the hole or in front of it.
  const lamp = uniform(new Vector3());
  const rocks = new AsteroidPoints(
    {
      capacity: CLOUD,
      star: lamp,
      starColor: uniform(new Vector3(1, 1, 1)),
      screen: stage.screen,
      lens,
    },
    new Float32Array(3 * CLOUD).fill(1),
  );
  const gas = new GasScene(CLOUD, lens, stage.screen.pixelAngle);
  const noise = await createNoise();
  const disk = new LensedDisk(lens, stage, noise);
  stage.scene.add(rocks.mesh, gas.mesh, disk.group);
  const random = createRandom(3);
  const cloud = Array.from({ length: CLOUD }, () => {
    // Half of a ring on the plane of the page, seen from its edge, and thick.
    const [turn, far] = [Math.PI * (random() - 0.5), 3 + 5 * random()];
    return [far * Math.cos(turn), far * Math.sin(turn), 2.4 * (random() - 0.5)] as const;
  });
  const placeSmall = (distance: number, { rock, cloud: side, stream }: DOMStringMap) => {
    const list = side
      ? cloud.map(([x, y, z]) => [side === 'front' ? -x : x, y, z, 0.02])
      : rock
        ? [rock.split(',').map(Number)]
        : [];
    rocks.places.fill(0);
    list.forEach(([x = 0, y = 0, z = 0, size = 0], i) => {
      rocks.places.set([distance + x, y, z, size], 4 * i);
    });
    // The light comes from behind the camera.
    lamp.value.set(-1e4, 0, 0);
    rocks.finish();
    gas.begin();
    if (stream) {
      const places = new Float64Array(
        cloud.flatMap(([x, y, z]) => [distance + (stream === 'front' ? -x : x), y, 0.1 * z]),
      );
      const numbers = Int32Array.from(cloud, (_, i) => i);
      const { eye, screen } = stage;
      const axis = (k: number) => new Vector3().setFromMatrixColumn(eye.matrixWorld, k).toArray();
      gas.add(
        {
          places,
          numbers,
          neighbors: findNeighbors(numbers, places, CLOUD),
          camera: [0, 0, 0],
          right: axis(0),
          up: axis(1),
          pixelAngle: screen.pixelAngle.value,
          count: CLOUD,
          radius: 1,
          seen: 1,
          temperature: 6000,
          age: 10,
          hole: { place: [distance, 0, 0], radius: 1 },
        },
        stage.width * stage.height,
      );
    }
    gas.finish();
  };
  stage.glow.value = 0;
  await stage.prepare();
  const reader = new LightReader(renderer, lens);
  const overlay = document.createElement('div');
  overlay.className = 'notice';
  overlay.dataset['distance'] = '20';
  overlay.textContent = 'Comparing the light paths of the graphics card with an integration…';
  let busy = true;
  compare(reader, lens, renderer)
    .then((checks) => {
      const table = document.createElement('table');
      table.innerHTML =
        '<tr><th>Camera (radii)</th><th>Sky (px)</th><th>Main image (px)</th><th>Second image (px)</th><th>Close (px)</th><th>Distance</th><th>Energy</th><th>Small bodies</th></tr>';
      for (const { distance, sky, main, second, close, radius, energy, size } of checks) {
        const row = table.insertRow();
        for (const text of [
          String(distance),
          ...[sky, main, second, close].map((v) => v.toFixed(3)),
          `${(100 * radius).toFixed(3)}%`,
          `${(100 * energy).toFixed(3)}%`,
          `${(100 * size).toFixed(2)}%`,
        ]) {
          row.insertCell().textContent = text;
        }
      }
      overlay.replaceChildren(table);
      overlay.dataset['checks'] = JSON.stringify(checks);
      overlay.dataset['impact'] = String(CRITICAL_IMPACT_PARAMETER);
    })
    .catch((error: unknown) => {
      overlay.textContent = `The comparison failed: ${String(error)}`;
      overlay.dataset['checks'] = '[]';
    })
    .finally(() => (busy = false));

  return {
    bodyCount: 1,
    overlay,
    resize: (width, height) => stage.resize(width, height),
    render() {
      if (busy) return;
      const distance = Number(overlay.dataset['distance']);
      lens.place([distance, 0, 0], 1);
      lens.update(renderer);
      const small = [overlay.dataset['rock'], overlay.dataset['cloud'], overlay.dataset['stream']];
      placeBall(distance, overlay.dataset['body']);
      if (small.some(Boolean)) sky.value = 0;
      disk.place('disk' in overlay.dataset ? DISK : null, 1, 0, { physical: 0 });
      placeSmall(distance, overlay.dataset);
      stage.eye.up.set(0, 0, 1);
      stage.eye.lookAt(1, 0, 0);
      stage.eye.updateMatrixWorld();
      stage.render();
    },
    dispose() {
      reader.dispose();
      material.dispose();
      rocks.dispose();
      gas.dispose();
      disk.dispose();
      noise.dispose();
      for (const grid of grids) grid.dispose();
      lens.dispose();
      stage.dispose();
    },
  };
}

export const lightScene: SceneDefinition = { id: 'light', create };
