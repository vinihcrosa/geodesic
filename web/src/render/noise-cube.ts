import { Data3DTexture, LinearFilter, RGBAFormat, RepeatWrapping, type Node } from 'three/webgpu';
import { dot, int, texture3D, vec3, vec4 } from 'three/tsl';
import { SIZE, WAVES } from './noise-values';

/**
 * A cube of noise that repeats without a seam: distance to the center of the closest cell in red,
 * and three independent fields of waves in the others, with their middle at 0.5. Reading it is many
 * times faster than calculating noise in each pixel. A worker creates it.
 */
export async function createNoise(seed = 7): Promise<Data3DTexture> {
  const worker = new Worker(new URL('./noise-worker.ts', import.meta.url), { type: 'module' });
  const data = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<Uint8Array<ArrayBuffer>>) => resolve(event.data);
    worker.onerror = () => reject(new Error('The patterns of the image could not be created'));
    worker.postMessage(seed);
  }).finally(() => worker.terminate());
  const texture = new Data3DTexture(data, SIZE, SIZE, SIZE);
  texture.format = RGBAFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Distance to the closest cell in x and three values between -1 and 1 in the others, at a point in
 * space. `scale` is the number of cubes in each unit. The cube is turned, so that it never repeats
 * along a surface in a direction that the eye could find.
 */
export function readNoise(noise: Data3DTexture, point: Node<'vec3'>, scale: number): Node<'vec4'> {
  const turned = vec3(
    dot(point, vec3(0.36, 0.48, -0.8)),
    dot(point, vec3(-0.8, 0.6, 0)),
    dot(point, vec3(0.48, 0.64, 0.6)),
  );
  const value = texture3D(noise, turned.mul(scale), int(0));
  return vec4(value.r, value.gba.mul(2).sub(1));
}

/** The three fields of waves alone, with a number of waves in each unit. */
export const readWaves = (
  noise: Data3DTexture,
  point: Node<'vec3'>,
  frequency: number,
): Node<'vec3'> => readNoise(noise, point, frequency / WAVES).yzw;
