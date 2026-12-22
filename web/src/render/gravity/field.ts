import { Vector2, Vector4, type Node } from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  exp2,
  select,
  float,
  int,
  log2,
  uniform,
  uniformArray,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import { LIGHT_SPEED } from '../../sim/core';
import {
  ACCELERATION,
  HOLE,
  SOURCE_VALUES,
  STRENGTH_RANGE,
  attract,
  type GravityField,
} from '../../universe/gravity';

const LOG_3 = Math.log2(3);

/**
 * The gravity field on the graphics card: the same calculation as `GravityField`, with the bodies
 * as uniforms. It needs no compute shader, so WebGPU and WebGL 2 run the same code. Places are
 * relative to the camera, which keeps the precision next to a body.
 */
export class FieldNodes {
  private readonly places: Vector4[];
  private readonly sizes: Vector4[];
  private readonly drawn: Vector4[];
  private readonly placeNodes;
  private readonly sizeNodes;
  private readonly drawnNodes;
  private readonly count = uniform(0, 'int');

  constructor(room: number) {
    const create = () => Array.from({ length: room }, () => new Vector4());
    this.places = create();
    this.sizes = create();
    this.drawn = create();
    this.drawnNodes = uniformArray<'vec4'>(this.drawn, 'vec4');
    this.placeNodes = uniformArray<'vec4'>(this.places, 'vec4');
    this.sizeNodes = uniformArray<'vec4'>(this.sizes, 'vec4');
  }

  /** Sends the bodies to the graphics card. */
  update(field: GravityField, camera: Triple): void {
    this.count.value = field.count;
    for (let i = 0; i < field.count; i += 1) {
      const k = SOURCE_VALUES * i;
      const [x = 0, y = 0, z = 0, gm = 0] = field.places.subarray(k, k + SOURCE_VALUES);
      this.places[i]?.set(x - camera[0], y - camera[1], z - camera[2], gm);
      const [seen = 0, real = 0, from = 0, to = 0] = field.sizes.subarray(k, k + SOURCE_VALUES);
      this.sizes[i]?.set(seen, real, from, to);
      const [start = 0, end = 0, value = 0] = field.drawn.subarray(k, k + SOURCE_VALUES);
      const slope = start > 0 ? attract(gm, field.realDistance(i, start), 0)[0] : 0;
      this.drawn[i]?.set(start, end, value, slope);
    }
  }

  /** Runs `action` for each body, with its place and mass, and its sizes. */
  each(action: (place: Node<'vec4'>, sizes: Node<'vec4'>, index: Node<'int'>) => void): void {
    Loop({ start: int(0), end: this.count, type: 'int', condition: '<' }, ({ i }) => {
      const place = vec4(this.placeNodes.element(i)).toVar();
      const sizes = vec4(this.sizeNodes.element(i)).toVar();
      action(place, sizes, i);
    });
  }

  /**
   * Attraction at a place relative to the camera, in AU per day squared, and in `w` the potential, in
   * AU squared per day squared.
   */
  readonly sample = Fn(([point]: [Node<'vec3'>]) => {
    const sum = vec4(0).toVar();
    this.each((place, sizes) => {
      const offset = place.xyz.sub(point).toVar();
      const seen = offset.length().max(1e-20).toVar();
      const { pull, depth } = attraction(place.w, realDistance(seen, sizes), exp2(sizes.y));
      sum.addAssign(vec4(offset.mul(pull.div(seen)), depth));
    });
    return sum;
  });

  /** See `GravityField.drawnPotential`. */
  readonly drawnPotential = Fn(([point]: [Node<'vec3'>]) => {
    const sum = float(0).toVar();
    this.each((place, sizes, index) => {
      const drawn = vec4(this.drawnNodes.element(index)).toVar();
      const radius = exp2(sizes.x).toVar();
      const seen = place.xyz.sub(point).length().max(radius).toVar();
      const [from, to] = [drawn.x, drawn.y];
      If(seen.greaterThanEqual(to), () => {
        sum.subAssign(place.w.div(seen));
      })
        .ElseIf(seen.greaterThanEqual(from), () => {
          const width = to.sub(from).toVar();
          const part = seen.sub(from).div(width).toVar();
          const left = part.oneMinus().toVar();
          const end = place.w.div(to).toVar();
          const first = part.mul(2).add(1).mul(drawn.z).add(part.mul(width).mul(drawn.w));
          const last = part.mul(-2).add(3).mul(end).add(left.mul(width).mul(end).div(to));
          sum.addAssign(left.mul(left).mul(first).sub(part.mul(part).mul(last)));
        })
        .Else(() => {
          const surface = place.w.mul(radius).mul(exp2(sizes.y.mul(-2)));
          const inner = (radii: Node<'float'>) => {
            const far = radii.div(3).toVar();
            const square = far.mul(far);
            return select(
              radii.lessThanEqual(3),
              float(1)
                .div(radii)
                .sub(1 / 3),
              float(1).div(square.mul(square)).sub(1).div(12),
            );
          };
          const apart = inner(seen.div(radius)).sub(inner(from.div(radius)));
          sum.addAssign(drawn.z.sub(surface.mul(apart)));
        });
    });
    return sum;
  });

  /** Attraction at a place, as in `sample`, and in `w` the distance to the center of the closest body. */
  readonly pull = Fn(([point]: [Node<'vec3'>]) => {
    const sum = vec4(0, 0, 0, 1e9).toVar();
    this.each((place, sizes) => {
      const offset = place.xyz.sub(point).toVar();
      const seen = offset.length().max(1e-20).toVar();
      const { pull } = attraction(place.w, realDistance(seen, sizes), exp2(sizes.y));
      sum.assign(vec4(sum.xyz.add(offset.mul(pull.div(seen))), sum.w.min(seen)));
    });
    return sum;
  });

  /** Ends of the scale of strengths, as powers of ten in m/s². See `strengthLevel`. */
  readonly range = uniform(new Vector2(...STRENGTH_RANGE));

  /** Place of an attraction in AU per day squared on that scale, from 0 to 1. */
  readonly level = (attraction: Node<'float'>): Node<'float'> => {
    const power = log2(attraction.mul(ACCELERATION).max(1e-20)).mul(Math.LOG10E * Math.LN2);
    return power.sub(this.range.x).div(this.range.y.sub(this.range.x)).clamp(0, 1);
  };
}

/** See `GravityField.realDistance`. */
function realDistance(seen: Node<'float'>, sizes: Node<'vec4'>): Node<'float'> {
  const distance = log2(seen).toVar();
  const radii = distance.sub(sizes.x).toVar();
  const own = radii.add(radii.sub(LOG_3).max(0).mul(1.5)).add(sizes.y).min(distance).toVar();
  const part = distance.sub(sizes.z).div(sizes.w.sub(sizes.z)).clamp(0, 1).toVar();
  const far = part.mul(part).mul(part.mul(-2).add(3));
  return exp2(own.add(distance.sub(own).mul(far)));
}

/** See `attract`, the same law in double precision. */
function attraction(gm: Node<'float'>, distance: Node<'float'>, radius: Node<'float'>) {
  const d = distance.toVar();
  const pull = float(0).toVar();
  const depth = float(0).toVar();
  If(radius.lessThanEqual(gm.mul((HOLE * 2) / LIGHT_SPEED ** 2)), () => {
    const gap = radius.div(d).oneMinus().max(0).toVar();
    pull.assign(gm.div(d).div(d).mul(gap).mul(gap));
    depth.assign(gm.div(d.max(radius)).negate());
  })
    .ElseIf(d.greaterThan(radius), () => {
      pull.assign(gm.div(d).div(d));
      depth.assign(gm.div(d).negate());
    })
    .Else(() => {
      const part = d.div(radius).toVar();
      pull.assign(gm.mul(part).div(radius).div(radius));
      depth.assign(gm.mul(-0.5).mul(part.mul(part).negate().add(3)).div(radius));
    });
  return { pull, depth };
}
