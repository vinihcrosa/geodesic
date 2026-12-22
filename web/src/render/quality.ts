export const QUALITIES = ['low', 'medium', 'high', 'ultra'] as const;
export type Quality = (typeof QUALITIES)[number];
/** What the user chose. With `auto`, the application chooses the level. */
export type QualityChoice = Quality | 'auto';

/** What changes between levels. */
export interface QualitySettings {
  /** Internal resolution on each axis, relative to the screen. */
  readonly resolution: number;
  /** Samples per pixel at the edges of bodies. */
  readonly samples: 0 | 4;
  /** Segments around the largest spheres. */
  readonly segments: number;
  /** Samples of a texture seen from the side. */
  readonly anisotropy: number;
  /** Edges of the triangles of asteroids, on average, in pixels. Larger ones need less triangles. */
  readonly asteroidEdge: number;
  /** Uses the largest version of the textures. The next one needs a quarter of the memory. */
  readonly fullTextures: boolean;
  /** Most sparks and clouds of dust that impacts can have at the same time. */
  readonly particles: number;
  /** Most lines of the gravity field. */
  readonly fieldLines: number;
}

export const SETTINGS: Record<Quality, QualitySettings> = {
  low: {
    resolution: 0.55,
    samples: 0,
    segments: 128,
    anisotropy: 2,
    asteroidEdge: 9,
    fullTextures: false,
    particles: 1500,
    fieldLines: 240,
  },
  medium: {
    resolution: 0.8,
    samples: 4,
    segments: 256,
    anisotropy: 4,
    asteroidEdge: 6,
    fullTextures: true,
    particles: 4000,
    fieldLines: 420,
  },
  high: {
    resolution: 1,
    samples: 4,
    segments: 384,
    anisotropy: 8,
    asteroidEdge: 5,
    fullTextures: true,
    particles: 8000,
    fieldLines: 640,
  },
  ultra: {
    resolution: 1.4,
    samples: 4,
    segments: 384,
    anisotropy: 16,
    asteroidEdge: 4,
    fullTextures: true,
    particles: 14_000,
    fieldLines: 640,
  },
};

export const isQuality = (name: unknown): name is Quality =>
  QUALITIES.some((quality) => quality === name);

/** The level below, or null when there is none. */
export const lowerQuality = (quality: Quality): Quality | null =>
  QUALITIES[QUALITIES.indexOf(quality) - 1] ?? null;

/** What the browser tells about the computer. Not every browser tells everything. */
export interface ComputerHints {
  readonly hardwareConcurrency?: number;
  /** In GB, up to 8. */
  readonly deviceMemory?: number;
}

/**
 * First level on a computer that was never measured. Browsers do not tell the speed of the graphics
 * card, so this only avoids a slow start on small computers. The frame time decides the rest.
 */
export function initialQuality({ hardwareConcurrency, deviceMemory }: ComputerHints): Quality {
  return (hardwareConcurrency ?? 8) <= 4 || (deviceMemory ?? 8) <= 4 ? 'medium' : 'high';
}

const STORAGE_KEY = 'geodesic.quality';

/** The choice of a previous visit. Storage can be blocked by the browser. */
export function savedQuality(): QualityChoice {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isQuality(value) ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveQuality(choice: QualityChoice): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // The choice is only valid for this visit.
  }
}
