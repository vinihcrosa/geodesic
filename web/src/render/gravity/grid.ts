import {
  DoubleSide,
  InstancedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  Vector3,
  Vector4,
  type Node,
} from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  attribute,
  exp,
  float,
  int,
  max,
  mix,
  positionGeometry,
  select,
  smoothstep,
  sqrt,
  uniform,
  uniformArray,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import type { Deformation } from '../../universe/deformation';
import type { Lens } from '../lens/lens';
import type { ScreenUniforms } from '../technical/ribbons';
import type { FieldNodes } from './field';
import { rampColor } from './ramp';
import { bendLine, besideShadow, sideOf, stripGeometry, toClip } from './strips';

/** The volume and the sheet have different sizes, compared with the distance of the camera. */
const SHAPES = {
  volume: { radius: 1.15, cell: 0.33, rings: 10, points: 121 },
  sheet: { radius: 1.9, cell: 0.12, rings: 44, points: 181 },
} as const;
/** Depth of the sheet, compared with the width of its wells. Deeper ones would look far from their bodies. */
const DEPTH = 0.55;
/** Movement of a point that makes it completely bright, compared with the distance of the camera. */
const PULL = { volume: 0.33, sheet: 0.1 } as const;
/** Visibility of one of every two lines. */
const WEAK = 0.42;
export type GridShape = keyof typeof SHAPES;

export interface GridPlace {
  readonly center: Triple;
  /** The point of the regular grid that the contraction takes to the center. */
  readonly origin: Triple;
  /** Distance of the camera, in AU. */
  readonly view: number;
  /** Visible radius of the body in the center, in AU. */
  readonly body: number;
  /** See `Deformation.sinkOutside`. */
  readonly level: number;
  /** Number of lines, compared with the first value. */
  readonly density: number;
}

/** The bodies that move the grid, as uniforms. See `Deformation`. */
export class DeformationNodes {
  private readonly centers: Vector4[];
  private readonly places: Vector4[];
  private readonly centerNodes;
  private readonly placeNodes;
  private readonly count = uniform(0, 'int');
  private readonly room: number;

  constructor(room: number) {
    this.room = room;
    const create = () => Array.from({ length: room }, () => new Vector4());
    this.centers = create();
    this.places = create();
    this.centerNodes = uniformArray<'vec4'>(this.centers, 'vec4');
    this.placeNodes = uniformArray<'vec4'>(this.places, 'vec4');
  }

  /** Places are relative to the camera, which keeps the precision next to a body. */
  update(deformation: Deformation, [x, y, z]: Triple): void {
    const count = (this.count.value = Math.min(deformation.count, this.room));
    for (let i = 0; i < count; i += 1) {
      const width = deformation.widths[i] ?? 0;
      const center = deformation.centers[i] ?? [0, 0, 0];
      const place = deformation.places[i] ?? center;
      this.centers[i]?.set(center[0] - x, center[1] - y, center[2] - z, width);
      this.places[i]?.set(place[0] - x, place[1] - y, place[2] - z, width);
    }
  }

  /** See `Deformation.move`. */
  readonly move = Fn(([point]: [Node<'vec3'>]) => {
    const result = point.toVar();
    Loop({ start: int(0), end: this.count, type: 'int', condition: '<' }, ({ i }) => {
      const well = vec4(this.centerNodes.element(i)).toVar();
      const offset = well.xyz.sub(result).toVar();
      const ratio = well.w.mul(well.w).div(offset.dot(offset).max(1e-24)).toVar();
      const root = sqrt(ratio.add(1)).toVar();
      result.addAssign(offset.mul(ratio.div(root.mul(root.add(1)))));
    });
    return result;
  });

  /** How far the sheet is under a point: the depths of the wells there, one over another. */
  readonly sink = Fn(([point]: [Node<'vec3'>]) => {
    const sum = float(0).toVar();
    Loop({ start: int(0), end: this.count, type: 'int', condition: '<' }, ({ i }) => {
      const well = vec4(this.placeNodes.element(i)).toVar();
      const offset = well.xyz.sub(point).toVar();
      const square = well.w.mul(well.w).toVar();
      sum.addAssign(square.div(sqrt(offset.dot(offset).add(square))));
    });
    return sum;
  });
}

/**
 * The grid that the masses contract: three families of lines in space, or two of them as a flat sheet
 * that sinks. The vertex shader calculates every point, so nothing is downloaded or sent for each
 * frame besides the bodies.
 *
 * The center of the grid follows the body in the center of the view. The size of the cells follows the
 * distance of the camera in steps of two: when the camera moves away, every second line disappears
 * gradually, and the cells are then twice as large.
 */
export class FieldGrid {
  readonly mesh: Mesh;
  readonly opacity = uniform(1);
  private readonly shape;
  private readonly geometry;
  private readonly material = new MeshBasicNodeMaterial();
  /** Center of the regular grid relative to the camera. */
  private readonly origin = uniform(new Vector3());
  private readonly center = uniform(new Vector3());
  private readonly cell = uniform(1);
  /** From 0 to 1 while every second line disappears. */
  private readonly next = uniform(0);
  private readonly radius = uniform(1);
  private readonly view = uniform(1);
  /** Visible radius of the body in the center. */
  private readonly body = uniform(0);
  /** See `Deformation.sinkOutside`. */
  private readonly level = uniform(0);

  constructor(
    kind: GridShape,
    field: FieldNodes,
    deformation: DeformationNodes,
    screen: ScreenUniforms,
    /** Bends the lines in space. The sheet is a drawing and not a place, so it does not have one. */
    lens: Lens | null,
  ) {
    const shape = (this.shape = SHAPES[kind]);
    const { points } = shape;
    const flat = kind === 'sheet';
    const places = listLines(shape.rings, flat);
    this.geometry = stripGeometry(points, places.length / 3);
    this.geometry.setAttribute('line', new InstancedBufferAttribute(places, 3));

    /** Axis of the line, and its place on the other two axes, in cells. */
    const line = attribute<'vec3'>('line', 'vec3');
    const axis = line.x;
    const { cell, radius, view } = this;
    const aside = line.yz.mul(cell).toVar();
    const room = radius.mul(radius).sub(aside.dot(aside)).toVar();
    /** Each line only covers its part of the sphere, so its points are where they are needed. */
    const half = sqrt(max(room, 0)).toVar();
    const along = (column: Node<'float'>) => {
      const part = column.div((points - 1) / 2).sub(1);
      return part.mul(part.mul(part).mul(0.45).add(0.55)).mul(half);
    };
    const regular = (column: Node<'float'>): Node<'vec3'> => {
      const t = along(column);
      const x = vec3(t, aside.x, aside.y);
      const y = vec3(aside.x, t, aside.y);
      const z = vec3(aside.x, aside.y, t);
      return select(axis.lessThan(0.5), x, select(axis.lessThan(1.5), y, z));
    };
    const place = (column: Node<'float'>): Node<'vec3'> => {
      const start = regular(column).toVar();
      if (!flat) return deformation.move(this.origin.add(start));
      const point = this.center.add(start).toVar();
      return point.sub(vec3(0, 0, deformation.sink(point).sub(this.level).mul(DEPTH)));
    };

    const column = positionGeometry.x;
    // What the parts of the shader share is calculated once, in the main function.
    const look = varying(vec4(0), 'vGridLook');
    const width = varying(float(1), 'vGridWidth');
    /** Place along the line, in cells. */
    const mark = varying(float(0), 'vGridMark');
    const side = varying(float(0), 'vGridSide');
    const sightLine = varying(vec3(0, 0, 1), 'vGridSight');
    const { material } = this;
    material.transparent = true;
    material.depthWrite = false;
    material.side = DoubleSide;
    material.forceSinglePass = true;
    material.vertexNode = Fn(() => {
      const result = vec4(0, 0, -1, 1).toVar();
      // One of every two lines is weaker. It disappears before the cells grow, when another one of
      // every two becomes weaker, so nothing changes at that moment.
      const strengthOf = (index: Node<'float'>) => {
        const odd = index.abs().mod(2);
        const second = index.abs().div(2).floor().mod(2);
        const weak = mix(float(1), float(WEAK), second.mul(this.next));
        return mix(weak, this.next.oneMinus().mul(WEAK), odd);
      };
      const shown = strengthOf(line.y).mul(strengthOf(line.z)).toVar();
      If(room.greaterThan(0).and(shown.greaterThan(0.004)), () => {
        const start = regular(column).toVar();
        const here = place(column).toVar();
        const reach = start.length().div(radius).toVar();
        const lost = flat
          ? this.center.add(start).sub(here).length()
          : this.origin.add(start).sub(here).sub(this.origin.sub(this.center)).length();
        const pull = smoothstep(0.02, 1.1, lost.div(view.mul(PULL[kind]))).toVar();
        const apart = here.length().div(view).toVar();
        // The part at the distance of the center stands out, and nothing passes next to the camera.
        const near = smoothstep(0.25, 0.95, apart);
        const far = exp(max(apart.sub(1), 0).mul(flat ? -0.8 : -1.7));
        // Lines in front of the body in the center do not cover it.
        const sight = here.mul(this.center.dot(here).div(here.dot(here).max(1e-30)));
        const beside = this.center.sub(sight).length().div(this.body);
        const front = smoothstep(1, 1.5, beside).max(smoothstep(0.98, 1.02, apart));
        const end = smoothstep(flat ? 0.35 : 0.15, 1, reach).oneMinus();
        const level = field.level(field.sample(here).xyz.length()).toVar();
        // In the volume, the lines of the plane through the center are the ones that stand out.
        const middle = flat
          ? float(1)
          : select(axis.lessThan(1.5).and(line.z.equal(0)), float(1), float(0));
        // Very close to a body the whole view is inside its well, and fewer lines are enough.
        const calm = smoothstep(0.12, 0.32, this.body.div(view)).mul(0.5).oneMinus();
        const base = flat ? float(0.4) : middle.mul(0.22).add(0.26);
        const alpha = base
          .add(pull.mul(flat ? 0.35 : 0.7))
          .mul(near)
          .mul(calm)
          .mul(far)
          .mul(front.mul(0.9).add(0.1))
          .mul(end);
        const half = screen.ratio.mul(pull.mul(0.45).add(0.55)).add(1).toVar();
        look.assign(
          vec4(
            rampColor(level).mul(pull.mul(0.7).add(0.85)).mul(level.oneMinus().mul(1.3).add(1)),
            alpha.mul(shown),
          ),
        );
        mark.assign(along(column).div(cell));
        width.assign(half);
        side.assign(positionGeometry.y.mul(half));
        const before = place(max(column.sub(1), 0)).toVar();
        const after = place(column.add(1).min(points - 1)).toVar();
        if (lens) {
          look.w.mulAssign(bendLine(lens, before, here, after));
          sightLine.assign(here);
        }
        const offset = positionGeometry.y.mul(half);
        result.assign(sideOf(toClip(here).toVar(), toClip(before), toClip(after), offset, screen));
      });
      return result;
    })();
    const edge = smoothstep(max(width.sub(1.5), 0), width, side.abs()).oneMinus();
    // Where lines cross, a brighter part shows the corners of the cells.
    const corner = mark.sub(mark.round()).abs();
    const knot = smoothstep(0.015, 0.09, corner).oneMinus().toVar();
    material.colorNode = look.xyz.mul(knot.mul(0.9).add(1));
    material.opacityNode = look.w
      .mul(knot.mul(1.1).add(1))
      .mul(edge)
      .mul(lens ? besideShadow(lens, sightLine) : 1)
      .mul(this.opacity)
      .clamp(0, 1);
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  place(camera: Triple, at: GridPlace): void {
    const { center, origin, view, density } = at;
    const { shape } = this;
    const size = Math.log2((view * shape.cell) / density);
    const cell = 2 ** Math.floor(size);
    this.cell.value = cell;
    this.next.value = size - Math.floor(size);
    this.radius.value = view * shape.radius;
    this.view.value = view;
    this.body.value = at.body;
    this.level.value = at.level;
    this.origin.value.set(origin[0] - camera[0], origin[1] - camera[1], origin[2] - camera[2]);
    this.center.value.set(center[0] - camera[0], center[1] - camera[1], center[2] - camera[2]);
    // The lines are in order, so the ones outside of the sphere are not even started.
    const rings = Math.min(Math.floor((view * shape.radius) / cell), shape.rings);
    const families = shape === SHAPES.sheet ? 2 : 3;
    const ring = 2 * rings + 1;
    this.geometry.instanceCount = families * (shape === SHAPES.sheet ? ring : ring * ring);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Axis and place of each line, in cells. The ones that are closer to the center come first. */
function listLines(rings: number, flat: boolean): Float32Array {
  const list: number[] = [];
  for (let ring = 0; ring <= rings; ring += 1) {
    for (let axis = 0; axis < (flat ? 2 : 3); axis += 1) {
      for (let a = -ring; a <= ring; a += 1) {
        const high = flat ? 0 : ring;
        for (let b = -high; b <= high; b += 1) {
          if (Math.max(Math.abs(a), Math.abs(b)) === ring) list.push(axis, a, b);
        }
      }
    }
  }
  return new Float32Array(list);
}
