/** Angle between two points of a trail, in radians. */
const SPACING = Math.PI / 90;
/** A body that turns more than this between two frames has no visible path. */
const LARGEST_TURN = 0.7;

/**
 * The recent path of a body around its parent. Points are taken by angle and not by time, so
 * fast and slow orbits have the same quality. The oldest points disappear after one turn.
 */
export class Trail {
  static readonly LENGTH = 170;
  /** Points relative to the parent, as x, y and z. */
  private readonly points = new Float64Array(3 * Trail.LENGTH);
  private first = 0;
  count = 0;

  clear(): void {
    this.count = 0;
  }

  /** Follows the body to a new position relative to the parent. */
  update(x: number, y: number, z: number): void {
    if (this.count === 0) {
      this.add(x, y, z);
      return;
    }
    const last = this.offset(this.count - 1);
    const px = this.points[last] ?? 0;
    const py = this.points[last + 1] ?? 0;
    const pz = this.points[last + 2] ?? 0;
    const across = Math.hypot(py * z - pz * y, pz * x - px * z, px * y - py * x);
    const angle = Math.atan2(across, px * x + py * y + pz * z);
    if (angle > LARGEST_TURN) this.clear();
    if (angle >= SPACING) this.add(x, y, z);
  }

  /** Coordinate `axis` of a point. The oldest one is the number 0. */
  get(index: number, axis: 0 | 1 | 2): number {
    return this.points[this.offset(index) + axis] ?? 0;
  }

  private offset(index: number): number {
    return 3 * ((this.first + index) % Trail.LENGTH);
  }

  private add(x: number, y: number, z: number): void {
    if (this.count === Trail.LENGTH) this.first = (this.first + 1) % Trail.LENGTH;
    else this.count += 1;
    const offset = this.offset(this.count - 1);
    this.points[offset] = x;
    this.points[offset + 1] = y;
    this.points[offset + 2] = z;
  }
}
