/** How the surface of a body reflects light. */
export interface Appearance {
  /** Has a map of slopes. */
  readonly relief: boolean;
  /**
   * From 0, a dusty ground without atmosphere, almost as bright at the edge as in the center, to 1,
   * a surface that becomes darker at the edge.
   */
  readonly smoothness: number;
  /** Darkening of thick clouds towards the edge. */
  readonly limb: number;
  /** Softness of the line between day and night, from the light that air scatters. */
  readonly twilight: number;
  /** Brightness, relative to the map. */
  readonly brightness: number;
}

const ROCK: Appearance = {
  relief: false,
  smoothness: 0.35,
  limb: 0,
  twilight: 0,
  brightness: 1,
};
const GIANT: Appearance = {
  relief: false,
  smoothness: 1,
  limb: 0.42,
  twilight: 0.05,
  brightness: 1,
};

const APPEARANCES: Record<string, Partial<Appearance>> = {
  mercury: { relief: true, brightness: 0.95 },
  venus: { ...GIANT, limb: 0.25, twilight: 0.1, brightness: 1.02 },
  earth: { smoothness: 0.9, twilight: 0.04 },
  moon: { relief: true, smoothness: 0.2 },
  mars: { relief: true, smoothness: 0.6, twilight: 0.03 },
  jupiter: { ...GIANT, brightness: 1.06 },
  saturn: { ...GIANT, limb: 0.36 },
  uranus: { ...GIANT, limb: 0.3 },
  neptune: { ...GIANT, limb: 0.34 },
  titan: { ...GIANT, limb: 0.2, twilight: 0.12 },
  miranda: { relief: true },
  ariel: { relief: true },
  umbriel: { relief: true },
  titania: { relief: true },
  oberon: { relief: true },
};

export function appearanceOf(id: string): Appearance {
  return { ...ROCK, ...APPEARANCES[id] };
}
