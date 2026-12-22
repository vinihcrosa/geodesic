import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  UnsignedByteType,
} from 'three/webgpu';
import { createRandom } from '../random';

const SIZE = 512;

/** One channel of gradient noise that repeats at the edges, spread over the range from 0 to 1. */
function createChannel(random: () => number, firstPeriod: number): Float32Array {
  const values = new Float32Array(SIZE * SIZE);
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  let amplitude = 1;
  for (let period = firstPeriod; period <= SIZE / 4; period *= 2) {
    const angles = Float32Array.from({ length: period * period }, () => random() * Math.PI * 2);
    const slopeX = angles.map(Math.cos);
    const slopeY = angles.map(Math.sin);
    const corner = (x: number, y: number, dx: number, dy: number) => {
      const i = (y % period) * period + (x % period);
      return (slopeX[i] ?? 0) * dx + (slopeY[i] ?? 0) * dy;
    };
    const scale = period / SIZE;
    for (let y = 0; y < SIZE; y += 1) {
      const y0 = Math.floor(y * scale);
      const ty = y * scale - y0;
      const v = fade(ty);
      for (let x = 0; x < SIZE; x += 1) {
        const x0 = Math.floor(x * scale);
        const tx = x * scale - x0;
        const u = fade(tx);
        const low = corner(x0, y0, tx, ty) * (1 - u) + corner(x0 + 1, y0, tx - 1, ty) * u;
        const high =
          corner(x0, y0 + 1, tx, ty - 1) * (1 - u) + corner(x0 + 1, y0 + 1, tx - 1, ty - 1) * u;
        values[y * SIZE + x] = (values[y * SIZE + x] ?? 0) + amplitude * (low * (1 - v) + high * v);
      }
    }
    amplitude *= 0.6;
  }
  // The most extreme values are rare. Without them, the rest uses the whole range.
  const sorted = values.slice().sort();
  const low = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  const high = sorted[Math.floor(sorted.length * 0.99)] ?? 1;
  return values.map((value) => Math.min(Math.max((value - low) / (high - low), 0), 1));
}

/** Two independent channels of repeating noise, in red and green. */
export function createNoiseTexture(seed: number): DataTexture {
  const random = createRandom(seed);
  const channels = [createChannel(random, 4), createChannel(random, 8)];
  const data = new Uint8Array(SIZE * SIZE * 4).fill(255);
  channels.forEach((channel, offset) => {
    for (let i = 0; i < channel.length; i += 1) data[i * 4 + offset] = (channel[i] ?? 0) * 255;
  });
  const noise = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
  noise.wrapS = noise.wrapT = RepeatWrapping;
  noise.magFilter = LinearFilter;
  noise.minFilter = LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.anisotropy = 8;
  noise.needsUpdate = true;
  return noise;
}
