/**
 * Writes the quaternion that takes the axes x, y and z to three perpendicular directions, given one
 * after the other from some place of an array.
 */
export function quaternionFromAxes(
  axes: ArrayLike<number>,
  start: number,
  target: Float64Array | Float32Array,
  offset = 0,
): void {
  const at = (axis: number, k: number) => axes[start + 3 * axis + k] ?? 0;
  const [xx, yy, zz] = [at(0, 0), at(1, 1), at(2, 2)];
  // The largest component comes first, so that nothing is divided by a small number.
  const sizes = [1 + xx + yy + zz, 1 + xx - yy - zz, 1 - xx + yy - zz, 1 - xx - yy + zz];
  const largest = sizes.indexOf(Math.max(...sizes));
  const root = Math.sqrt(sizes[largest] ?? 1) / 2;
  const [a, b, c] = [at(1, 2) - at(2, 1), at(2, 0) - at(0, 2), at(0, 1) - at(1, 0)];
  const [d, e, f] = [at(0, 1) + at(1, 0), at(2, 0) + at(0, 2), at(1, 2) + at(2, 1)];
  const rest = [
    [a, b, c, 4 * root * root],
    [4 * root * root, d, e, a],
    [d, 4 * root * root, f, b],
    [e, f, 4 * root * root, c],
  ][largest] ?? [0, 0, 0, 1];
  for (let k = 0; k < 4; k += 1) target[offset + k] = (rest[k] ?? 0) / (4 * root);
}
