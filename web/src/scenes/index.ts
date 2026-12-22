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
    id: 'system',
    title: 'Solar system',
    summary: 'Travel between the Sun, the planets, Pluto and 19 moons',
    load: async () => (await import('./system')).systemScene,
  },
  {
    id: 'solar-system',
    title: 'Technical view',
    summary: 'Technical view of the Sun, planets, Pluto and 19 moons, from the data of 2026',
    load: async () => (await import('./technical')).solarSystemScene,
  },
  {
    id: 'stress',
    title: 'Stress test',
    summary: 'Technical view of the planets and 10,000 small bodies',
    load: async () => (await import('./technical')).stressScene,
  },
  {
    id: 'black-hole',
    title: 'Black hole',
    summary: 'Curved light, the shadow, the photon ring and an accretion disk',
    load: async () => (await import('./black-hole')).blackHoleScene,
  },
  {
    id: 'asteroids',
    title: 'Asteroid belt',
    summary: '10,000 asteroids attracted by the Sun, eight planets and Pluto',
    load: async () => (await import('./asteroids')).asteroids,
  },
  {
    id: 'stars',
    title: 'Stars',
    summary: 'Six stars from 3,000 to 28,000 K, to compare their colors',
    load: async () => (await import('./stars')).starsScene,
  },
  {
    id: 'scales',
    title: 'Scales',
    summary: 'Bodies from 50 to 70,000 km, seen from 100 km, to check the precision of the image',
    load: async () => (await import('./scales')).scales,
  },
  {
    id: 'calibration',
    title: 'Calibration',
    summary: 'A constant load that checks the performance measurements',
    load: async () => (await import('./calibration')).calibration,
  },
];
