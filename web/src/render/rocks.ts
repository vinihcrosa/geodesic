import { BufferAttribute, BufferGeometry, IcosahedronGeometry, Vector3 } from 'three/webgpu';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/** Small seeded generator (mulberry32) for repeatable shapes. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth random value between -1 and 1 at a point in space. */
function valueNoise(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const u = smooth(x - ix);
  const v = smooth(y - iy);
  const w = smooth(z - iz);
  const corner = (i: number, j: number, k: number) => {
    let h = Math.imul(ix + i, 374761393) ^ Math.imul(iy + j, 668265263);
    h = Math.imul(h ^ Math.imul(iz + k, 2147483647) ^ seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const plane = (k: number) =>
    mix(mix(corner(0, 0, k), corner(1, 0, k), u), mix(corner(0, 1, k), corner(1, 1, k), u), v);
  return mix(plane(0), plane(1), w);
}

interface Crater {
  readonly center: Vector3;
  /** Angular radius in radians. */
  readonly size: number;
  readonly depth: number;
}

/** Surface of a rock: distance from the center for each direction. */
function createSurface(seed: number): (direction: Vector3) => number {
  const random = createRandom(seed);
  const axes = new Vector3(1, 0.62 + 0.3 * random(), 0.5 + 0.3 * random());
  const lumps = Math.trunc(random() * 1e9);
  const craters: Crater[] = Array.from({ length: 26 }, (_, i) => {
    const z = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    const flat = Math.sqrt(1 - z * z);
    const size = 0.09 + 0.5 * (1 / (1 + i * 0.45)) * (0.6 + 0.4 * random());
    return {
      center: new Vector3(Math.cos(angle) * flat, Math.sin(angle) * flat, z),
      size,
      depth: size * (0.16 + 0.12 * random()),
    };
  });

  return (d) => {
    let radius = 1 / Math.hypot(d.x / axes.x, d.y / axes.y, d.z / axes.z);
    radius *= 1 + 0.2 * valueNoise(d.x * 1.3 + 7, d.y * 1.3, d.z * 1.3, lumps);
    let frequency = 2.7;
    let amplitude = 0.075;
    for (let octave = 0; octave < 4; octave += 1) {
      radius += amplitude * valueNoise(d.x * frequency, d.y * frequency, d.z * frequency, lumps);
      frequency *= 2.1;
      amplitude *= 0.48;
    }
    for (const { center, size, depth } of craters) {
      const t = Math.acos(Math.min(Math.max(d.dot(center), -1), 1)) / size;
      if (t < 1.5) {
        const bowl = t < 1 ? (t * t - 1) * depth : 0;
        const rim = 0.28 * depth * Math.exp(-(((t - 1) / 0.2) ** 2));
        radius += bowl + rim;
      }
    }
    return radius;
  };
}

/**
 * Creates a rock with bumps and craters. The same seed gives the same shape at every level of
 * detail. Phase 3 replaces these shapes with models made in Blender.
 */
export function createRockGeometry(seed: number, detail: number): BufferGeometry {
  const surface = createSurface(seed);
  const sphere = new IcosahedronGeometry(1, detail);
  sphere.deleteAttribute('normal');
  sphere.deleteAttribute('uv');
  const geometry = mergeVertices(sphere, 1e-5);
  const position = geometry.getAttribute('position');
  const normals = new Float32Array(position.count * 3);

  const d = new Vector3();
  const tangent = new Vector3();
  const bitangent = new Vector3();
  const point = (a: number, b: number) => {
    const p = d.clone().addScaledVector(tangent, a).addScaledVector(bitangent, b).normalize();
    return p.multiplyScalar(surface(p));
  };
  // Coarse levels average the slope over a larger area, as distance does.
  const step = 0.5 / (detail + 1);
  for (let i = 0; i < position.count; i += 1) {
    d.fromBufferAttribute(position, i).normalize();
    tangent.set(-d.y, d.x, 0);
    if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
    tangent.normalize();
    bitangent.crossVectors(d, tangent);
    const center = point(0, 0);
    const normal = point(step, 0)
      .sub(point(-step, 0))
      .cross(point(0, step).sub(point(0, -step)))
      .normalize();
    normal.toArray(normals, i * 3);
    position.setXYZ(i, center.x, center.y, center.z);
  }
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  return geometry;
}
