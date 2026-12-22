import { Group, Frustum, Matrix4, type Camera, type CoordinateSystem } from 'three/webgpu';
import library from '../../data/asteroid-shapes.json';
import { smooth } from '../../smooth';
import type { Appearance } from './appearance';
import { AsteroidMeshes, type MeshOptions } from './meshes';
import { AsteroidPoints, MESH_ONLY, POINT_ONLY, type PointOptions } from './points';

/** Fastest visible turn, in radians per second, as in rotation.ts. */
const FASTEST = 1.6;
/** Radius in pixels from which the shapes are worth their download. */
const SHAPES_FROM = 1.2;
/** Radius in pixels from which the light of a point follows the shape of its asteroid. */
const SHAPE_LIGHT = 0.8;
/** Longest distance from the center to the surface of any shape, in radii, with its proportions. */
const REACH = Math.max(...library.shapes.map(({ reach }) => reach)) * 1.2;

export type BeltOptions = Omit<PointOptions, 'capacity'> &
  Omit<MeshOptions, 'name' | 'levels' | 'shapes' | 'capacity'>;

/** What changes in each frame. */
export interface BeltView {
  /** x, y and z of each asteroid in the simulation, in AU. */
  readonly positions: Float64Array;
  /** Visible radius of each one, in AU. */
  readonly radii: Float64Array;
  readonly camera: ArrayLike<number>;
  /** Angle of a pixel of the image, in radians. */
  readonly pixelAngle: number;
  /** Time of the simulation in days, and real time since the frame before in seconds. */
  readonly time: number;
  readonly seconds: number;
  /** Heat of each one, from 0 to 1, or null when all of them are cold. */
  readonly heat: Float32Array | null;
}

/**
 * Every asteroid of the belt, and others that appear later. The ones that are smaller than a few pixels are points, and the others
 * are meshes with a level of detail. Nothing is created after the constructor.
 */
export class BeltScene {
  readonly group = new Group();
  private readonly looks: (Appearance | null)[];
  /** Distance from the camera to the closest asteroid, in AU, after `update`. */
  nearest = Infinity;
  /** Asteroids drawn as meshes in the last frame. */
  drawn = 0;
  readonly points: AsteroidPoints;
  private readonly meshes: AsteroidMeshes;
  private readonly count: number;
  /** Quaternion of each asteroid without its rotation, and the angle that it has turned. */
  private readonly turns: Float64Array;
  private readonly speeds: Float64Array;
  private readonly angles: Float64Array;
  private lastTime: number | null = null;
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly turn = new Float64Array(4);
  private readonly color: [number, number, number] = [0, 0, 0];

  /** `looks` has the first asteroids. There is room for `count` of them, see `setLook`. */
  constructor(looks: readonly Appearance[], count: number, options: BeltOptions) {
    this.count = count;
    this.looks = Array.from({ length: count }, () => null);
    this.turns = new Float64Array(4 * count);
    this.speeds = new Float64Array(count);
    this.angles = new Float64Array(count);
    this.points = new AsteroidPoints({ ...options, capacity: count }, new Float32Array(3 * count));
    looks.forEach((look, i) => this.setLook(i, look));
    this.meshes = new AsteroidMeshes({
      ...options,
      name: 'shapes',
      levels: library.levels,
      shapes: library.shapes.length,
      capacity: count,
    });
    this.group.add(this.points.mesh, this.meshes.group);
  }

  /** Changes how an asteroid looks. */
  setLook(index: number, look: Appearance): void {
    if (this.looks[index] === look) return;
    this.looks[index] = look;
    this.turns.set(look.turn, 4 * index);
    this.speeds[index] = look.speed;
    this.points.setColor(index, look.color);
  }

  /** Light of an asteroid that is drawn as a point, while it is hot. */
  warm(index: number, heat: number): void {
    const look = this.looks[index];
    if (!look) return;
    const [r, g, b] = look.color;
    const light = 3.5 * heat ** 2;
    this.points.setColor(index, [r + light, g + 0.32 * light, b + 0.06 * light]);
  }

  /** Reads the planes at the sides of the view. */
  aim(eye: Camera, system: CoordinateSystem): void {
    this.matrix.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix, system);
  }

  update({ positions, radii, camera, pixelAngle, time, seconds, heat }: BeltView): void {
    const { places } = this.points;
    const { meshes, speeds, angles, turn, color, looks } = this;
    const cx = camera[0] ?? 0;
    const cy = camera[1] ?? 0;
    const cz = camera[2] ?? 0;
    const fastest = FASTEST * seconds;
    const days = time - (this.lastTime ?? time);
    this.lastTime = time;
    const ready = meshes.ready;
    this.points.handover.value = ready ? 1 : 0;
    let nearest = Infinity;
    let wanted = false;
    meshes.begin();
    for (let i = 0; i < this.count; i += 1) {
      const x = (positions[3 * i] ?? 0) - cx;
      const y = (positions[3 * i + 1] ?? 0) - cy;
      const z = (positions[3 * i + 2] ?? 0) - cz;
      const radius = radii[i] ?? 0;
      if (radius === 0) {
        places[4 * i + 3] = 0;
        continue;
      }
      places[4 * i] = x;
      places[4 * i + 1] = y;
      places[4 * i + 2] = z;
      places[4 * i + 3] = radius;
      const distance = Math.sqrt(x * x + y * y + z * z);
      if (distance - REACH * radius < nearest) nearest = distance - REACH * radius;
      const pixels = radius / distance / pixelAngle;
      if (pixels < SHAPE_LIGHT) continue;
      if (pixels > SHAPES_FROM) wanted = true;
      const look = looks[i];
      if (!ready || !look || !this.sees(x, y, z, REACH * radius)) continue;
      // Faster turns would look like flicker.
      const passed = Math.min(Math.max((speeds[i] ?? 0) * days, -fastest), fastest);
      angles[i] = ((angles[i] ?? 0) + passed) % (4 * Math.PI);
      this.orient(i);
      // The point has the light of the visible side of the shape, so that the mesh can replace it.
      const seen = Math.sqrt(
        this.crossSection(look.axes, x / distance, y / distance, z / distance),
      );
      const change = 1 + (seen - 1) * smooth(SHAPE_LIGHT, POINT_ONLY, pixels);
      places[4 * i + 3] = radius * change;
      const size = pixels * change;
      if (size < POINT_ONLY) continue;
      const share = smooth(POINT_ONLY, MESH_ONLY, size);
      color[0] = look.color[0] * share;
      color[1] = look.color[1] * share;
      color[2] = look.color[2] * share;
      meshes.add(
        x,
        y,
        z,
        radius,
        pixels,
        turn,
        0,
        look.form,
        look.shape,
        color,
        look.kind,
        heat?.[i],
      );
    }
    meshes.finish();
    this.points.finish();
    this.drawn = meshes.count;
    this.nearest = nearest;
    if (wanted) meshes.load();
  }

  /** Writes in `turn` the orientation of an asteroid now: first its own rotation, around z. */
  private orient(index: number): void {
    const { turn, turns } = this;
    const half = (this.angles[index] ?? 0) / 2;
    const s = Math.sin(half);
    const c = Math.cos(half);
    const x = turns[4 * index] ?? 0;
    const y = turns[4 * index + 1] ?? 0;
    const z = turns[4 * index + 2] ?? 0;
    const w = turns[4 * index + 3] ?? 0;
    turn[0] = x * c + y * s;
    turn[1] = y * c - x * s;
    turn[2] = z * c + w * s;
    turn[3] = w * c - z * s;
  }

  /**
   * Area of the outline of an ellipsoid with the orientation of `turn`, seen from a direction,
   * compared with the one of a ball with the same volume. A long asteroid is small from its end.
   */
  private crossSection(axes: Appearance['axes'], x: number, y: number, z: number): number {
    const { turn } = this;
    const qx = turn[0] ?? 0;
    const qy = turn[1] ?? 0;
    const qz = turn[2] ?? 0;
    const qw = turn[3] ?? 0;
    // The direction along the axes of the asteroid.
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    const a = (x - qw * tx + qy * tz - qz * ty) * axes[1] * axes[2];
    const b = (y - qw * ty + qz * tx - qx * tz) * axes[0] * axes[2];
    const c = (z - qw * tz + qx * ty - qy * tx) * axes[0] * axes[1];
    return Math.sqrt(a * a + b * b + c * c);
  }

  /** Whether a sphere touches the view, without its near and far planes. */
  private sees(x: number, y: number, z: number, radius: number): boolean {
    for (let side = 0; side < 4; side += 1) {
      const plane = this.frustum.planes[side];
      if (!plane) return true;
      const { normal, constant } = plane;
      if (normal.x * x + normal.y * y + normal.z * z + constant < -radius) return false;
    }
    return true;
  }

  dispose(): void {
    this.points.dispose();
    this.meshes.dispose();
  }
}
