import {
  DataArrayTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  type CompressedTexture,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import type { QualitySettings } from '../quality';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

type TextureQuality = Pick<QualitySettings, 'anisotropy' | 'fullTextures'>;

/** Files downloaded and decoded at the same time. */
const PARALLEL = 4;

/**
 * Loads compressed textures. Decoding happens in workers, and each texture goes to the graphics
 * card in a different frame, so the scene continues to move.
 */
export class TextureStore {
  private readonly renderer: WebGPURenderer;
  private readonly quality: TextureQuality;
  private readonly loader = new KTX2Loader();
  private readonly loaded = new Map<string, Promise<Texture>>();
  /** How many times each texture was requested and not released. */
  private readonly uses = new Map<string, number>();
  private readonly waiting: { name: string; resolve: () => void }[] = [];
  /** Decoded textures that the graphics card does not have yet. */
  private readonly ready: { texture: Texture; resolve: (texture: Texture) => void }[] = [];
  private active = 0;
  private disposed = false;

  constructor(renderer: WebGPURenderer, quality: TextureQuality) {
    this.renderer = renderer;
    this.quality = quality;
    this.loader.setTranscoderPath('./basis/').setWorkerLimit(PARALLEL).detectSupport(renderer);
  }

  /** A texture by its path, without the end `.ktx2`. `urgent` ones come before the others. */
  load(name: string, urgent = false): Promise<Texture> {
    this.uses.set(name, (this.uses.get(name) ?? 0) + 1);
    let texture = this.loaded.get(name);
    if (!texture) {
      texture = this.start(name, urgent);
      this.loaded.set(name, texture);
      texture.catch(() => {
        // It can be requested again.
        this.loaded.delete(name);
        this.uses.delete(name);
      });
    }
    return texture;
  }

  /** One pixel, used until the real texture arrives. */
  flat(red: number, green: number, blue: number, layers = 1): Texture {
    const pixels = new Uint8Array(4 * layers).map((_, i) => [red, green, blue, 255][i % 4] ?? 0);
    const texture =
      layers > 1 ? new DataArrayTexture(pixels, 1, 1, layers) : new DataTexture(pixels, 1, 1);
    configure(texture, this.quality.anisotropy);
    texture.needsUpdate = true;
    return texture;
  }

  /** Sends at most one texture to the graphics card. To be called once per frame. */
  upload(): void {
    const next = this.ready.shift();
    if (!next) return;
    this.renderer.initTexture(next.texture);
    next.resolve(next.texture);
  }

  /** Releases a texture that is no longer visible, when no other body uses it. */
  release(name: string): void {
    const left = (this.uses.get(name) ?? 1) - 1;
    this.uses.set(name, left);
    if (left > 0 && !this.disposed) return;
    this.uses.delete(name);
    const texture = this.loaded.get(name);
    this.loaded.delete(name);
    texture?.then((value) => value.dispose()).catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    this.waiting.length = 0;
    this.ready.length = 0;
    for (const name of [...this.loaded.keys()]) this.release(name);
    this.loader.dispose();
  }

  private async start(name: string, urgent: boolean): Promise<Texture> {
    if (this.active >= PARALLEL) {
      await new Promise<void>((resolve) => {
        if (urgent) this.waiting.unshift({ name, resolve });
        else this.waiting.push({ name, resolve });
      });
    }
    this.active += 1;
    let texture: Texture;
    try {
      texture = await this.loader.loadAsync(`./${name}.ktx2`);
    } finally {
      this.active -= 1;
      this.waiting.shift()?.resolve();
    }
    configure(texture, this.quality.anisotropy);
    if (!this.quality.fullTextures && !name.endsWith('-far')) halve(texture);
    if (this.disposed) return texture;
    return new Promise((resolve) => this.ready.push({ texture, resolve }));
  }
}

/**
 * How textures are read. A material keeps the configuration of its first texture when another one
 * takes its place, so the temporary ones need the same.
 */
function configure(texture: Texture, anisotropy: number): void {
  texture.wrapS = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
}

/** Removes the largest version of a compressed texture, before it reaches the graphics card. */
function halve(texture: Texture): void {
  const [, next, ...rest] = (texture as CompressedTexture).mipmaps;
  if (!next) return;
  (texture as CompressedTexture).mipmaps = [next, ...rest];
  Object.assign(texture.image as object, { width: next.width, height: next.height });
}
