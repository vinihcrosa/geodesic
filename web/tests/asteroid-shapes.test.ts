import { readFile } from 'node:fs/promises';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Mesh, Vector3, type BufferGeometry } from 'three';
import { expect, test } from 'vitest';
import library from '../src/data/asteroid-shapes.json';
import measured from '../src/data/measured-asteroids.json';
import visited from '../src/data/visited-asteroids.json';
import { Grid } from '../src/render/asteroids/grid';
import { defined } from './helpers';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** Checks that every mesh of a file is closed, points to the outside and keeps the same volume. */
async function checkMeshes(file: string, shapes: readonly string[], levels: readonly number[]) {
  const content = await readFile(new URL(`../public/belt/${file}.glb`, import.meta.url));
  const { scene } = await loader.parseAsync(new Uint8Array(content).buffer, '');
  const corners = [new Vector3(), new Vector3(), new Vector3()] as const;
  for (const shape of shapes) {
    levels.forEach((cells, level) => {
      const name = `${shape}-${level}`;
      const mesh = scene.getObjectByName(name);
      if (!(mesh instanceof Mesh)) throw new Error(`${name} does not exist`);
      const geometry = mesh.geometry as BufferGeometry;
      const position = geometry.getAttribute('position');
      const place = geometry.getAttribute('uv');
      const index = defined(geometry.getIndex());
      expect(index.count / 3, name).toBe(2 * cells ** 2);

      // Points of the border of the grid that are the same place have the same number.
      const across = cells + 1;
      const joined = (vertex: number) => {
        const i = Math.round(place.getX(vertex) * cells);
        const j = Math.round(place.getY(vertex) * cells);
        const same = [[i, j]];
        if (j % cells === 0) same.push([cells - i, j]);
        if (i % cells === 0) same.push([i, cells - j]);
        if (i % cells === 0 && j % cells === 0) return 0;
        return Math.min(...same.map(([x = 0, y = 0]) => y * across + x));
      };
      const edges = new Set<number>();
      let volume = 0;
      for (let k = 0; k < index.count; k += 3) {
        const [a, b, c] = corners;
        corners.forEach((corner, n) => corner.fromBufferAttribute(position, index.getX(k + n)));
        volume += a.dot(b.clone().cross(c)) / 6;
        for (let n = 0; n < 3; n++) {
          const from = joined(index.getX(k + n));
          const to = joined(index.getX(k + ((n + 1) % 3)));
          const edge = from * across ** 2 + to;
          if (edges.has(edge)) throw new Error(`${name}: two triangles share a side of an edge`);
          edges.add(edge);
        }
      }
      // Closed: the triangle on the other side of each edge goes through it in the other direction.
      for (const edge of edges) {
        const opposite = (edge % across ** 2) * across ** 2 + Math.floor(edge / across ** 2);
        if (!edges.has(opposite)) throw new Error(`${name} is open`);
      }
      expect(volume / ((4 / 3) * Math.PI), name).toBeCloseTo(1, 2);
    });
  }
}

test('every shape of the library is a closed surface', async () => {
  expect(library.shapes.length).toBeGreaterThanOrEqual(30);
  expect(library.levels.length).toBeGreaterThanOrEqual(4);
  await checkMeshes('shapes', [...library.shapes.keys()].map(String), library.levels);
});

test('Bennu and Eros are closed surfaces with their published sizes', async () => {
  for (const { id, diameterKm } of visited.bodies) {
    const { levels, radiusKm } = measured[id as keyof typeof measured];
    await checkMeshes(id, [id], levels);
    expect(radiusKm / (diameterKm.value / 2), id).toBeGreaterThan(0.98);
    expect(radiusKm / (diameterKm.value / 2), id).toBeLessThan(1.02);
  }
  // The longest axes, from the publications of each mission.
  expect(measured.bennu.sizeKm[0]).toBeCloseTo(0.565, 1);
  expect(measured.eros.sizeKm[0]).toBeGreaterThan(32);
  expect(measured.eros.sizeKm[0]).toBeLessThan(35);
});

test('a level of detail ends exactly on the triangles of the next one', () => {
  const grid = new Grid([16, 8, 4]);
  const read = (geometry: BufferGeometry, name: string, k: number) => {
    const attribute = geometry.getAttribute(name);
    return Array.from({ length: attribute.itemSize }, (_, n) => attribute.getComponent(k, n));
  };
  for (const level of [0, 1]) {
    const [fine, coarse] = [grid.geometry(level), grid.geometry(level + 1)];
    // Any heights over the square, for the points of the coarse level.
    const height = (x: number, y: number) => Math.sin(12.9898 * x + 78.233 * y) * 43758.5453;
    const next = coarse.getAttribute('position');
    const heights = new Map<string, number>();
    for (let k = 0; k < next.count; k += 1) {
      heights.set(read(coarse, 'fine', k).join(), height(next.getX(k), next.getY(k)));
    }
    const index = defined(coarse.getIndex());
    const place = fine.getAttribute('position');
    for (let k = 0; k < place.count; k += 1) {
      const [a = 0, b = 0, c = 0, d = 0] = read(fine, 'coarse', k);
      const morphed =
        (defined(heights.get([a, b].join())) + defined(heights.get([c, d].join()))) / 2;
      const [x, y] = [place.getX(k), place.getY(k)];
      // The height at the same place of the coarse triangle that contains it.
      let found = NaN;
      for (let t = 0; t < index.count && Number.isNaN(found); t += 3) {
        const p = [0, 1, 2].map((n) => index.getX(t + n)) as [number, number, number];
        const [x0, y0, x1, y1, x2, y2] = p.flatMap((v) => [next.getX(v), next.getY(v)]) as [
          ...[number, number, number, number, number, number],
        ];
        const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
        const u = ((x - x0) * (y2 - y0) - (x2 - x0) * (y - y0)) / area;
        const v = ((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)) / area;
        if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
        const [h0, h1, h2] = p.map((i) => height(next.getX(i), next.getY(i))) as [
          ...[number, number, number],
        ];
        found = h0 + u * (h1 - h0) + v * (h2 - h0);
      }
      expect(morphed).toBeCloseTo(found, 5);
    }
  }
});

test('the detail changes without a jump', () => {
  const grid = new Grid([128, 64, 32, 16, 8]);
  let previous = grid.detail(5000, 5);
  expect(previous).toEqual({ level: 0, morph: 0 });
  for (let radius = 4990; radius > 0.5; radius *= 0.999) {
    const now = grid.detail(radius, 5);
    if (now.level !== previous.level) {
      expect(now.level).toBe(previous.level + 1);
      expect(previous.morph).toBe(1);
      expect(now.morph).toBe(0);
    } else {
      expect(Math.abs(now.morph - previous.morph)).toBeLessThan(0.01);
    }
    previous = now;
  }
  expect(previous.level).toBe(4);
});
