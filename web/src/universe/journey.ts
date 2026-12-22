/**
 * Path between two views, by van Wijk and Nuij, "Smooth and efficient zooming and panning" (2003).
 *
 * Moving sideways looks fast when the camera is close and slow when it is far. This path moves away,
 * crosses the distance and approaches again in such a way that the image seems to change at the
 * same speed all the time, whatever the sizes.
 */
export interface Journey {
  /** Length of the path, as perceived. One unit is a change of the view by a factor of about e. */
  readonly length: number;
  /**
   * The view at a point of the path from 0 to `length`: the part of the way already done, from 0 to
   * 1, and the distance between the camera and what it looks at.
   */
  at(point: number): { readonly share: number; readonly distance: number };
}

/** Balance between moving away and moving sideways. The authors measured that people prefer 1.4. */
const CURVE = 1.4;

/** `apart` is the distance between the two centers. The others are distances of the camera to them. */
export function planJourney(apart: number, from: number, to: number): Journey {
  const rho2 = CURVE * CURVE;
  // Too close to notice any movement sideways: only the distance changes.
  if (apart < 1e-6 * Math.min(from, to)) {
    const ratio = Math.log(to / from);
    const length = Math.max(Math.abs(ratio) / CURVE, 1e-9);
    return {
      length,
      at(point) {
        const share = Math.min(Math.max(point / length, 0), 1);
        return { share, distance: from * Math.exp(ratio * share) };
      },
    };
  }
  const change = to * to - from * from;
  const reach = rho2 * rho2 * apart * apart;
  const start = -Math.asinh((change + reach) / (2 * from * rho2 * apart));
  const end = -Math.asinh((change - reach) / (2 * to * rho2 * apart));
  const length = (end - start) / CURVE;
  const highest = from * Math.cosh(start);
  return {
    length,
    at(point) {
      if (point <= 0) return { share: 0, distance: from };
      if (point >= length) return { share: 1, distance: to };
      const position = CURVE * point + start;
      const travelled = (highest / rho2) * (Math.tanh(position) - Math.tanh(start));
      return {
        share: Math.min(Math.max(travelled / apart, 0), 1),
        distance: highest / Math.cosh(position),
      };
    },
  };
}
