/**
 * Precomputed tables for the deflection of light around a black hole.
 *
 * Adapted to TypeScript from black_hole/preprocess/functions.cc and black_hole/functions.glsl of
 * https://github.com/ebruneton/black_hole_shader. Changes: Runge-Kutta integration with larger
 * steps, exact position of the closest approach, a larger table of inverse radii, and times stored in
 * a form that can be interpolated.
 *
 * Copyright (c) 2020 Eric Bruneton
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holders nor the names of its
 *    contributors may be used to endorse or promote products derived from
 *    this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
 * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */
import { CRITICAL_E_SQUARED, stepPath } from './geodesic';

export const DEFLECTION_WIDTH = 512;
export const DEFLECTION_HEIGHT = 512;
export const INVERSE_RADIUS_WIDTH = 256;
export const INVERSE_RADIUS_HEIGHT = 128;

/** Two values for each texel. */
export interface LightTables {
  /** Deflection angle and time (see `PathState`), by e² and u. */
  readonly deflection: Float32Array<ArrayBuffer>;
  /** Inverse radius and time (see `PathState`), by e² and angle. */
  readonly inverseRadius: Float32Array<ArrayBuffer>;
}

/** Largest angle step. Straighter and faster paths use smaller ones. */
const STEP = 1.5e-3;

export function deflectionV(eSquared: number, u: number): number {
  if (eSquared > CRITICAL_E_SQUARED) {
    const x = u < 2 / 3 ? -Math.sqrt(2 / 3 - u) : Math.sqrt(u - 2 / 3);
    return (Math.sqrt(2 / 3) + x) / (Math.sqrt(2 / 3) + Math.sqrt(1 / 3));
  }
  return 1 - Math.sqrt(Math.max(1 - u / closestApproach(eSquared), 0));
}

/** Inverse radius of the closest approach of light that escapes. */
export function closestApproach(eSquared: number): number {
  const x = (2 / CRITICAL_E_SQUARED) * eSquared - 1;
  return 1 / 3 + (2 / 3) * Math.sin(Math.asin(x) / 3);
}

function computeDeflection(): Float32Array<ArrayBuffer> {
  const width = DEFLECTION_WIDTH;
  const height = DEFLECTION_HEIGHT;
  const table = new Float32Array(width * height * 2);
  for (let i = 0; i < width; i += 1) {
    const x = i / (width - 1) - 0.5;
    const falloff = -Math.expm1(-50 * x * x);
    const eSquared = x < 0 ? CRITICAL_E_SQUARED * falloff : CRITICAL_E_SQUARED / falloff;
    const e = Math.sqrt(eSquared);
    const h = STEP / (1 + 3 * e);
    const state = { u: 0, slope: e, time: 0 };
    let phi = 0;
    let previousRow = 0;
    let previousDeflection = 0;
    let previousTime = 0;
    for (;;) {
      const before = { ...state };
      stepPath(state, e, h);
      let fraction = 1;
      const turned = state.slope <= 0;
      const captured = state.u >= 1;
      if (turned) fraction = before.slope / (before.slope - state.slope);
      else if (captured) fraction = (1 - before.u) / (state.u - before.u);
      const ended = turned || captured;
      phi += h * fraction;
      const u = ended ? (turned ? closestApproach(eSquared) : 1) : state.u;
      const slope = turned ? 0 : before.slope + (state.slope - before.slope) * fraction;
      const time = before.time + (state.time - before.time) * fraction;
      const deflection = phi - Math.atan2(u, slope);
      const row = ended ? height - 1 : deflectionV(eSquared, u) * (height - 1);
      for (let k = Math.ceil(previousRow); k < row || (ended && k === row); k += 1) {
        const t = row > previousRow ? (k - previousRow) / (row - previousRow) : 1;
        const texel = (k * width + i) * 2;
        table[texel] = previousDeflection + (deflection - previousDeflection) * t;
        table[texel + 1] = previousTime + (time - previousTime) * t;
      }
      if (ended) break;
      previousRow = row;
      previousDeflection = deflection;
      previousTime = time;
    }
  }
  return table;
}

function computeInverseRadius(): Float32Array<ArrayBuffer> {
  const width = INVERSE_RADIUS_WIDTH;
  const height = INVERSE_RADIUS_HEIGHT;
  const table = new Float32Array(width * height * 2);
  for (let i = 0; i < width; i += 1) {
    const eSquared = (1 / Math.min(Math.max(i / (width - 1), 0.001), 0.9999) - 1) / 6;
    const e = Math.sqrt(eSquared);
    const lastAngle = (1 + eSquared) / (1 / 3 + 2 * eSquared * e);
    const substeps = Math.max(8, Math.ceil(lastAngle / (height - 1) / (STEP * 2)));
    const h = lastAngle / (height - 1) / substeps;
    const state = { u: 0, slope: e, time: 0 };
    for (let k = 0; k < height; k += 1) {
      const texel = (k * width + i) * 2;
      table[texel] = state.u;
      table[texel + 1] = state.time;
      for (let step = 0; step < substeps && state.u < 1; step += 1) stepPath(state, e, h);
    }
  }
  return table;
}

export function computeLightTables(): LightTables {
  return { deflection: computeDeflection(), inverseRadius: computeInverseRadius() };
}
