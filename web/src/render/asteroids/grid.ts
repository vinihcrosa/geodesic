import { BufferAttribute, BufferGeometry } from 'three/webgpu';

/**
 * The square grid that every asteroid shape shares, folded into a closed surface as an octahedral
 * map. `tools/assets/asteroid_shapes.py` creates the shapes on the same grid.
 *
 * The positions of all levels of detail of a shape are in one layer of a texture. The first level is
 * at the left and the others in a column at its right.
 */
export class Grid {
  /** Cells on each side, for each level, from the most detailed one. Each one has half of them. */
  readonly levels: readonly number[];
  readonly width: number;
  readonly height: number;
  /** Place of the first point of each level in the texture. */
  private readonly starts: readonly (readonly [number, number])[];

  constructor(levels: readonly number[]) {
    this.levels = levels;
    const [first = 1, ...others] = levels;
    let row = 0;
    this.starts = [
      [0, 0],
      ...others.map((cells): [number, number] => {
        const start = row;
        row += cells + 1;
        return [first + 1, start];
      }),
    ];
    this.width = first + 1 + (others[0] ?? -1) + 1;
    this.height = Math.max(first + 1, row);
  }

  /** Place in the texture of a point of a level. */
  texel(level: number, i: number, j: number): [number, number] {
    const [x, y] = this.starts[level] ?? [0, 0];
    return [x + i, y + j];
  }

  /**
   * Triangles of a level, without positions. For each vertex:
   *
   * - `position`: its place in the square, from 0 to 1, which is also the one in the maps;
   * - `fine`: the place of its position in the texture;
   * - `coarse`: the same for the two points of the next level that are around it. In the middle of
   *   both, the vertex is exactly on the triangles of that level.
   */
  geometry(level: number): BufferGeometry {
    const cells = this.levels[level] ?? 1;
    const next = Math.min(level + 1, this.levels.length - 1);
    const across = cells + 1;
    const place = new Float32Array(3 * across ** 2);
    const fine = new Float32Array(2 * across ** 2);
    const coarse = new Float32Array(4 * across ** 2);
    const index: number[] = [];
    for (let j = 0; j <= cells; j += 1) {
      for (let i = 0; i <= cells; i += 1) {
        const vertex = j * across + i;
        place.set([i / cells, j / cells, 0], 3 * vertex);
        fine.set(this.texel(level, i, j), 2 * vertex);
        const same = parallel(i, j, cells);
        const [x, y] = [i % 2, j % 2];
        const points =
          next === level
            ? [i, j, i, j]
            : same
              ? [(i + x) / 2, (j - y) / 2, (i - x) / 2, (j + y) / 2]
              : [(i - x) / 2, (j - y) / 2, (i + x) / 2, (j + y) / 2];
        const [a = 0, b = 0, c = 0, d = 0] = points;
        coarse.set([...this.texel(next, a, b), ...this.texel(next, c, d)], 4 * vertex);
        if (i === cells || j === cells) continue;
        const [right, below, opposite] = [vertex + 1, vertex + across, vertex + across + 1];
        if (same) index.push(vertex, right, below, right, opposite, below);
        else index.push(vertex, right, opposite, vertex, opposite, below);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(place, 3));
    geometry.setAttribute('fine', new BufferAttribute(fine, 2));
    geometry.setAttribute('coarse', new BufferAttribute(coarse, 4));
    geometry.setIndex(index);
    return geometry;
  }

  /**
   * Level for a body with this radius in pixels, and how much of the way to the next one, from 0
   * to 1. A level is completely turned into the next one before that one takes its place.
   */
  detail(radius: number): { level: number; morph: number } {
    // The equator has twice as many edges as the grid has cells on a side.
    const wanted = Math.log2(((this.levels[0] ?? 1) * EDGE) / (Math.PI * Math.max(radius, 1e-9)));
    const last = this.levels.length - 1;
    const level = Math.min(Math.max(Math.floor(wanted), 0), last);
    if (level === last || wanted <= 0) return { level, morph: 0 };
    return { level, morph: Math.min(Math.max((wanted - level - 0.3) / 0.65, 0), 1) };
  }
}

/** Shortest edge of the triangles on the image, on average, in pixels. */
const EDGE = 5;

/** True where the diagonal of a cell goes up to the right, as the fold of that quarter. */
function parallel(i: number, j: number, cells: number): boolean {
  return i < cells / 2 === j < cells / 2;
}
