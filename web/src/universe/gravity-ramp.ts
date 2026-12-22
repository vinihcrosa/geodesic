/**
 * Colors of the strength of gravity, from weak to strong. The lightness always increases, and the hue
 * goes from blue to yellow, which people with the common deficiencies of color vision tell apart.
 * `web/tests/gravity-ramp.test.ts` checks both.
 */
export const RAMP = ['#0a1442', '#2440a8', '#3576d8', '#49b3d6', '#8ed0a4', '#f6e58d', '#fffbe6'];

/** The same colors for the legend. */
export const RAMP_GRADIENT = `linear-gradient(to right, ${RAMP.join(', ')})`;
