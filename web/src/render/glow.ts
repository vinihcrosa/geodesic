import type { Node, TextureNode } from 'three/webgpu';
import {
  Fn,
  floor,
  fract,
  luminance,
  rtt,
  screenUV,
  smoothstep,
  textureSize,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

/**
 * Levels of the light, from the image to a very small copy of it. `scale` is how many times smaller
 * than the image they are. `width` is the one of the filter that creates them, in pixels of the level
 * before, and `share` their part of the light.
 *
 * The sum looks as the one of BloomNode with a radius of 0.75, which needs 12 passes instead of 6. The
 * first filter has only 16 samples because it is the expensive one.
 */
const LEVELS = [
  { scale: 4, width: 2, share: 0.27 },
  { scale: 12, width: 2.21, share: 0.5 },
  { scale: 36, width: 2.13, share: 0.63 },
  { scale: 108, width: 2.13, share: 0.76 },
  { scale: 270, width: 1.73, share: 0.7 },
];

/** Samples of a filter in a direction. Each one is between two pixels and reads both of them. */
const offsets = (width: number) => {
  const side = Array.from({ length: Math.ceil(width) }, (_, i) => 2 * i + 1);
  return [...side.map((offset) => -offset).reverse(), ...side];
};

/** Reads a small image without visible squares: a cubic filter made of four samples. */
const readSoftly = (source: TextureNode): Node<'vec3'> =>
  Fn(() => {
    const size = vec2(textureSize(source, 0)).toVar();
    const place = screenUV.mul(size).sub(0.5).toVar();
    const f = fract(place).toVar();
    const g = f.oneMinus().toVar();
    // Sum of the first two and of the last two weights of a B-spline, and the place between them.
    const first = f.mul(f).mul(f.mul(3).sub(6)).add(4).toVar();
    const last = g.mul(g).mul(g.mul(3).sub(6)).add(4).toVar();
    const low = g.mul(g).mul(g).add(first).toVar();
    const high = f.mul(f).mul(f).add(last).toVar();
    const base = floor(place).add(0.5).toVar();
    const a = base.add(first.div(low)).sub(1).div(size).toVar();
    const b = base.add(f.mul(f).mul(f).div(high)).add(1).div(size).toVar();
    const top = source
      .sample(a)
      .rgb.mul(low.x)
      .add(source.sample(vec2(b.x, a.y)).rgb.mul(high.x));
    const bottom = source
      .sample(vec2(a.x, b.y))
      .rgb.mul(low.x)
      .add(source.sample(b).rgb.mul(high.x));
    return top.mul(low.y).add(bottom.mul(high.y)).div(36);
  })();

export interface Glow {
  /** Light to add to the image. */
  readonly light: Node<'vec3'>;
  dispose(): void;
}

/**
 * Light that spreads around what is brighter than `threshold`, as in a camera. The time of a graphics
 * card depends here on the number of passes more than on their pixels, mostly on WebGL 2.
 */
export function createGlow(
  image: TextureNode,
  adjust: (light: Node<'vec3'>) => Node<'vec3'>,
  threshold: number,
  strength: number,
): Glow {
  /** Reduces an image, with a soft filter that no small light can escape from. */
  const reduce = (
    source: TextureNode,
    width: number,
    read: (light: Node<'vec3'>) => Node<'vec3'>,
  ) => {
    const places = offsets(width);
    const weight = (offset: number) => Math.exp((-0.5 * offset ** 2) / width ** 2);
    const total = places.reduce((sum, offset) => sum + weight(offset), 0) ** 2;
    return Fn(() => {
      const pixel = vec2(1)
        .div(vec2(textureSize(source, 0)))
        .toVar();
      const sum = vec3(0).toVar();
      for (const y of places) {
        for (const x of places) {
          const at = screenUV.add(pixel.mul(vec2(x, y)));
          sum.addAssign(read(source.sample(at).rgb).mul((weight(x) * weight(y)) / total));
        }
      }
      return vec4(sum, 1);
    })();
  };
  const bright = (light: Node<'vec3'>) => {
    const color = adjust(light).toVar();
    return color.mul(smoothstep(threshold, threshold + 0.01, luminance(color)));
  };
  const target = (node: Node<'vec4'>, scale: number) =>
    rtt(node, null, null, {
      resolutionScale: 1 / scale,
      depthBuffer: false,
      generateMipmaps: false,
    });

  const levels: ReturnType<typeof target>[] = [];
  for (const { scale, width } of LEVELS) {
    const previous = levels.at(-1);
    const light = previous ? reduce(previous, width, (v) => v) : reduce(image, width, bright);
    levels.push(target(light, scale));
  }
  const mixed = target(
    Fn(() => {
      const sum = vec3(0).toVar();
      levels.forEach((level, k) => {
        const light = k === 0 ? level.sample(screenUV).rgb : readSoftly(level);
        sum.addAssign(light.mul((LEVELS[k]?.share ?? 0) * strength));
      });
      return vec4(sum, 1);
    })(),
    LEVELS[0]?.scale ?? 1,
  );
  return {
    light: readSoftly(mixed),
    dispose() {
      for (const node of [...levels, mixed]) node.dispose();
    },
  };
}
