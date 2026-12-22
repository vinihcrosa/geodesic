import type { Triple } from '../../sim/messages';

/**
 * Gas and dust around a body. Lengths are radii of the body. The amounts of light that is scattered
 * or absorbed are optical depths, in red, green and blue, of a vertical path through all the air.
 */
export interface Air {
  /** Height at which the density is 2.7 times lower. Larger than the real one, to be visible. */
  readonly scale: number;
  /** Light scattered by molecules, in every direction. Half of the real value on the Earth. */
  readonly gas: Triple;
  /** Light scattered by dust and drops, mostly forward. */
  readonly dust: Triple;
  readonly absorbed: Triple;
  /** Part of the light that dust sends forward, from 0 to 1. */
  readonly forward: number;
}

/** Above this many scale heights there is almost no air. */
export const TOP = 8;
const AIRS: Record<string, Air> = {
  earth: {
    scale: 0.0045,
    gas: [0.022, 0.056, 0.15],
    dust: [0.019, 0.019, 0.019],
    absorbed: [0.008, 0.018, 0.001],
    forward: 0.78,
  },
  mars: {
    scale: 0.006,
    gas: [0.002, 0.004, 0.008],
    dust: [0.1, 0.08, 0.058],
    absorbed: [0.006, 0.02, 0.045],
    forward: 0.68,
  },
  venus: {
    scale: 0.0035,
    gas: [0.004, 0.009, 0.02],
    dust: [0.13, 0.125, 0.11],
    absorbed: [0, 0.01, 0.04],
    forward: 0.75,
  },
  titan: {
    scale: 0.016,
    gas: [0.01, 0.03, 0.1],
    dust: [0.42, 0.25, 0.09],
    absorbed: [0.02, 0.16, 0.42],
    forward: 0.6,
  },
  pluto: {
    scale: 0.009,
    gas: [0.001, 0.002, 0.004],
    dust: [0.007, 0.009, 0.012],
    absorbed: [0, 0, 0],
    forward: 0.55,
  },
};

export const airOf = (id: string): Air | null => AIRS[id] ?? null;
/** Height of the air that is drawn, in radii of the body. */
export const airHeight = (id: string) => TOP * (AIRS[id]?.scale ?? 0);
