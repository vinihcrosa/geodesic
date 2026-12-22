import { readFile } from 'node:fs/promises';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Mesh, Vector3, type BufferGeometry } from 'three';
import { expect, test } from 'vitest';
import library from '../src/data/asteroid-shapes.json';
import { defined } from './helpers';

test('every asteroid shape is closed, points to the outside and keeps its volume', async () => {
  const file = await readFile(new URL('../public/belt/shapes.glb', import.meta.url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(new Uint8Array(file).buffer, '');
  expect(library.shapes.length).toBeGreaterThanOrEqual(30);
  expect(library.levels.length).toBeGreaterThanOrEqual(4);

  const corners = [new Vector3(), new Vector3(), new Vector3()] as const;
  for (let shape = 0; shape < library.shapes.length; shape++) {
    library.levels.forEach((cells, level) => {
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
});
