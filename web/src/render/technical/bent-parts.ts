/** Largest turn of a part of the image around the hole, in radians, and most parts of a segment. */
const LARGEST_TURN = 0.09;
const MOST_PARTS = 40;

/**
 * How many parts keep the turn of the image small around the line from the camera to the hole. The
 * ends of the segment, a and b, are relative to the hole, whose place is x, y, z from the camera.
 */
export function bentParts(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  x: number,
  y: number,
  z: number,
): number {
  const square = x * x + y * y + z * z;
  const [a, b] = [(ax * x + ay * y + az * z) / square, (bx * x + by * y + bz * z) / square];
  if (a <= 0 || b <= 0) return 1;
  const [px, py, pz] = [ax - a * x, ay - a * y, az - a * z];
  const [dx, dy, dz] = [bx - b * x - px, by - b * y - py, bz - b * z - pz];
  const length = Math.hypot(dx, dy, dz);
  if (length === 0) return 1;
  // The closest point of the segment to that line.
  const t = Math.min(Math.max(-(px * dx + py * dy + pz * dz) / length ** 2, 0), 1);
  const closest = Math.hypot(px + dx * t, py + dy * t, pz + dz * t);
  return Math.min(Math.ceil(length / (LARGEST_TURN * closest + length / MOST_PARTS)), MOST_PARTS);
}
