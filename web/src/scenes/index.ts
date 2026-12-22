import type { SceneDefinition } from '../render/scene';

/** Scenes that can be opened. Each one loads its code only when needed. */
export interface SceneEntry {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  load(): Promise<SceneDefinition>;
}

export const scenes: readonly SceneEntry[] = [
  {
    id: 'black-hole',
    title: 'Black hole',
    summary: 'Curved light, the shadow, the photon ring and an accretion disk',
    load: async () => (await import('./black-hole')).blackHoleScene,
  },
  {
    id: 'asteroids',
    title: 'Asteroid belt',
    summary: '10,000 asteroids attracted by the Sun, eight planets and Ceres',
    load: async () => (await import('./asteroids')).asteroids,
  },
  {
    id: 'calibration',
    title: 'Calibration',
    summary: 'A constant load that checks the performance measurements',
    load: async () => (await import('./calibration')).calibration,
  },
];
