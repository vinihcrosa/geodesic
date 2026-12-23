import {
  DataTexture,
  FloatType,
  NearestFilter,
  NodeMaterial,
  QuadMesh,
  RGBAFormat,
  RenderTarget,
  Vector2,
  Vector3,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  abs,
  acos,
  atan,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  int,
  ivec2,
  log,
  min,
  mix,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  textureLoad,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import { CRITICAL_E_SQUARED } from '../black-hole/geodesic';
import {
  CLOSEST_CAMERA,
  FINEST,
  LAST_ANGLE,
  LightPaths,
  PATH_HEIGHT,
  PATH_WIDTH,
  RAY_WIDTH,
  pathTable,
} from './paths';

type Float = Node<'float'>;
type Vec3 = Node<'vec3'>;

const TURN = 2 * Math.PI;
const CRITICAL_E = Math.sqrt(CRITICAL_E_SQUARED);

/** Size of the image that says where each place around the hole is seen: by distance and angle. */
const PLACES_WIDTH = 128;
const PLACES_HEIGHT = 256;
/** Range of the angles of its rows. */
const FIRST_ANGLE = 1e-4;
const ANGLES = TURN - 2 * FIRST_ANGLE;
/** Change of angle that measures how fast the path of the light changes, as a part of the edge. */
const NUDGE = 0.01;
/** Steps of the search for each place, in the logarithm of the distance to the edge and in angle. */
const SEARCH = 26;

/** The path of the light of a pixel, or of a direction. See paths.ts. */
export interface Ray {
  /** Away from the hole, towards the side of the pixel, and the normal of the plane of the path. */
  readonly ex: Vec3;
  readonly ey: Vec3;
  readonly ez: Vec3;
  /** Angle from the center of the hole, with its sine and cosine. */
  readonly eta: Float;
  readonly sine: Float;
  readonly cosine: Float;
  readonly eSquared: Float;
  readonly start: Float;
  readonly turn: Float;
  /** Change of the direction in the sky for each change of `eta`. */
  readonly stretch: Float;
  /** 1 when the light comes from the sky, and 0 when it would come from the hole. */
  readonly escapes: Float;
}

/** How the light of a place arrives. See `Lens.follow`. */
export interface Light {
  readonly place: Vec3;
  readonly toEye: Vec3;
  readonly path: Pick<Ray, 'eSquared' | 'cosine' | 'start' | 'turn'>;
  /** Side of the hole where the light passes, and angle around the hole that it crosses. */
  readonly side: Vec3;
  readonly phi: Float;
  /** Angle in the image from the center of the hole, and the direction seen by someone at rest. */
  readonly eta: Float;
  readonly seen: Vec3;
  /** Directions across the light in its plane, where it leaves the place and where it arrives. */
  readonly beside: Vec3;
  readonly outward: Vec3;
  /** Normal of that plane. */
  readonly normal: Vec3;
  /** Real distances to the camera and to the hole, in radii of the horizon. */
  readonly near: Float;
  readonly far: Float;
}

/** Closer than this, in radii of the horizon, the light that goes around the hole can be visible. */
const NEXT_TO_HOLE = 60;

/** The gas around a hole starts at the last stable orbit, in radii of the horizon. */
const GAS_START = 3;

const createTable = (data: Float32Array<ArrayBuffer>, width: number, height: number) => {
  const table = new DataTexture(data, width, height, RGBAFormat, FloatType);
  table.minFilter = table.magFilter = NearestFilter;
  table.needsUpdate = true;
  return table;
};

/** Inverse of the closest distance of light that is not captured. */
export const closestApproach = (eSquared: Float): Float => {
  const x = eSquared
    .mul(2 / CRITICAL_E_SQUARED)
    .sub(1)
    .clamp(-1, 1);
  return sin(x.asin().div(3))
    .mul(2 / 3)
    .add(1 / 3);
};

/** The same, or the horizon for the light that the hole takes. */
const closestOf = (eSquared: Float): Float =>
  select(eSquared.lessThan(CRITICAL_E_SQUARED), closestApproach(eSquared), 1);

/**
 * The black hole that bends light, for everything that is drawn.
 *
 * Lengths are radii of its horizon as it is on screen. Light follows the exact paths of general
 * relativity around a hole that does not rotate, for a camera at rest at that distance.
 */
export class Lens {
  /** 1 when there is a hole that bends light. */
  readonly on = uniform(0);
  /** Direction from the hole to the camera, distance and radius of its horizon in AU. */
  readonly axis = uniform(new Vector3(1, 0, 0));
  readonly radius = uniform(10);
  readonly size = uniform(1);
  /** Angle of the edge of the shadow. */
  readonly edge = uniform(0.1);
  /** Rate of a clock at the camera, compared with one far away. */
  readonly lapse = uniform(1);
  /** Velocity of the camera from the hole, where the speed of light is 1. */
  readonly velocity = uniform(new Vector3());
  /** Axis of the gas around the hole, and its outer edge, or zero. */
  readonly gasAxis = uniform(new Vector3(0, 0, 1));
  readonly gasEdge = uniform(0);
  readonly paths = new LightPaths();
  private readonly spans = uniform(new Vector2(1, 1));
  private readonly rays = createTable(this.paths.rays, RAY_WIDTH, 2);
  private readonly curves = createTable(pathTable(), PATH_WIDTH, PATH_HEIGHT);
  private readonly places = new RenderTarget(PLACES_WIDTH, PLACES_HEIGHT, {
    type: FloatType,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthBuffer: false,
  });
  private readonly finder = new NodeMaterial();
  private readonly quad = new QuadMesh(this.finder);
  private outdated = true;

  constructor() {
    this.finder.fragmentNode = this.findPlaces();
  }

  /** Follows the hole. `center` is relative to the camera, and `size` is its radius on screen, in AU. */
  place(center: Triple, size: number, velocity: Triple = [0, 0, 0]): void {
    const distance = Math.hypot(...center);
    const radius = Math.max(distance / size, CLOSEST_CAMERA);
    this.on.value = 1;
    this.axis.value.set(...center).multiplyScalar(-1 / distance);
    this.velocity.value.set(...velocity);
    this.size.value = size;
    this.radius.value = radius;
    this.lapse.value = Math.sqrt(1 - 1 / radius);
    if (!this.paths.place(radius)) return;
    this.edge.value = this.paths.edge;
    this.spans.value.set(
      Math.log1p(this.paths.span(0) / FINEST),
      Math.log1p(this.paths.span(1) / FINEST),
    );
    this.rays.needsUpdate = true;
    this.outdated = true;
  }

  clear(): void {
    this.on.value = 0;
  }

  /** Calculates where everything is seen, when the distance of the camera changed. */
  update(renderer: WebGPURenderer): void {
    if (!this.outdated || this.on.value === 0) return;
    this.outdated = false;
    renderer.setRenderTarget(this.places);
    this.quad.render(renderer);
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    this.rays.dispose();
    this.curves.dispose();
    this.places.dispose();
    this.finder.dispose();
  }

  // ------------------------------------------------------------------ paths

  /** Direction where an observer who does not move sees the light, from the one of the camera. */
  toRest(direction: Vec3): Vec3 {
    return aberrate(direction, this.velocity.negate());
  }

  toCamera(direction: Vec3): Vec3 {
    return aberrate(direction, this.velocity);
  }

  /** Energy of the light for the camera, compared with an observer at rest at the same place. */
  shift(direction: Vec3): Float {
    const { velocity } = this;
    return dot(velocity, direction).add(1).div(dot(velocity, velocity).oneMinus().sqrt());
  }

  private energy(sine: Float, cosine: Float): Float {
    const u = this.radius.reciprocal().toVar();
    const slope = u.mul(this.lapse).mul(cosine).div(sine);
    return slope.mul(slope).add(u.mul(u).mul(u.oneMinus()));
  }

  /** `start`, `turn` and the change of the direction in the sky, by the angle from the hole. */
  private readRay(eta: Float): Vec3 {
    const apart = eta.sub(this.edge).toVar();
    const outside = apart.greaterThan(0);
    const x = log(abs(apart).div(FINEST).add(1))
      .div(select(outside, this.spans.x, this.spans.y))
      .clamp(0, 1)
      .mul(RAY_WIDTH - 1)
      .toVar();
    const i = floor(x)
      .min(RAY_WIDTH - 2)
      .toVar();
    const row = select(outside, int(0), int(1)).toVar();
    const at = (k: number) => textureLoad(this.rays, ivec2(i.toInt().add(k), row)).xyz;
    const value = mix(at(0), at(1), x.sub(i)).toVar();
    return vec3(value.xy, value.z.div(abs(apart).add(FINEST)));
  }

  /** The path of the light that arrives from a direction, for an observer at rest. */
  ray(direction: Vec3): Ray {
    const ex = this.axis;
    const cosine = dot(direction, ex).negate().clamp(-1, 1).toVar();
    const across = direction.add(ex.mul(cosine)).toVar();
    const sine = across.length().max(1e-6).toVar();
    const ey = across.div(sine).toVar();
    const eta = atan(sine, cosine).toVar();
    const values = this.readRay(eta).toVar();
    return {
      ex,
      ey,
      ez: cross(ex, ey).toVar(),
      eta,
      sine,
      cosine,
      eSquared: this.energy(sine, cosine).toVar(),
      start: values.x,
      turn: values.y,
      stretch: values.z,
      escapes: step(this.edge, eta),
    };
  }

  /** Another path in the plane of one of them. */
  rayAt(ray: Ray, angle: Float): Ray {
    const eta = angle.toVar();
    const [sine, cosine] = [sin(eta).max(1e-6).toVar(), cos(eta).toVar()];
    const values = this.readRay(eta).toVar();
    return {
      ...ray,
      eta,
      sine,
      cosine,
      eSquared: this.energy(sine, cosine).toVar(),
      start: values.x,
      turn: values.y,
      stretch: values.z,
      escapes: step(this.edge, eta),
    };
  }

  /** Inverse of the distance to the hole at an angle around it. It is negative beyond the sky. */
  inverseRadius({ eSquared, start, turn }: Pick<Ray, 'eSquared' | 'start' | 'turn'>, phi: Float) {
    const at = turn.sub(abs(start.add(phi).sub(turn))).toVar();
    const e = sqrt(eSquared).toVar();
    return select(at.lessThan(0), e.mul(at), this.readPath(e, at)).toVar();
  }

  private readPath(e: Float, at: Float): Float {
    const outside = e.lessThan(CRITICAL_E);
    const part = select(outside, e.div(CRITICAL_E), float(CRITICAL_E).div(e)).oneMinus().max(0);
    const half = part.sqrt().mul(0.5);
    const x = select(outside, float(0.5).sub(half), half.add(0.5))
      .mul(PATH_WIDTH - 1)
      .toVar();
    const { least, more, width } = LAST_ANGLE;
    const apart = e.sub(CRITICAL_E).toVar();
    const last = float(more).div(abs(apart).div(width).add(1)).add(least).div(apart.max(0).add(1));
    const y = at
      .div(last)
      .clamp(0, 1)
      .mul(PATH_HEIGHT - 1)
      .toVar();
    const i = floor(x)
      .min(PATH_WIDTH - 2)
      .toVar();
    const j = floor(y)
      .min(PATH_HEIGHT - 2)
      .toVar();
    const texel = textureLoad(this.curves, ivec2(i.toInt(), j.toInt())).toVar();
    const fx = x.sub(i).toVar();
    return mix(mix(texel.x, texel.y, fx), mix(texel.z, texel.w, fx), y.sub(j)).mul(e);
  }

  /**
   * Energy of the light of gas that turns in a circle around `normal`, when it arrives at a camera
   * at rest, compared with the one that left the gas. The light keeps the angular momentum of its
   * path. `radii` is the real distance to the hole, and `shown` the one on screen.
   */
  gasShift(ray: Pick<Ray, 'ez' | 'eSquared'>, normal: Vec3, radii: Float, shown: Float): Float {
    const speed = sqrt(radii.mul(2).reciprocal());
    const towards = dot(ray.ez, normal).negate().div(sqrt(ray.eSquared).mul(shown));
    return sqrt(float(1).sub(float(1.5).div(radii)))
      .div(float(1).sub(speed.mul(towards)))
      .div(this.lapse);
  }

  // ----------------------------------------------------------------- places

  /**
   * An estimate of the angle where something is seen, from the usual formula for weak gravity. The
   * image of `findPlaces` only has what is missing, which is smooth.
   */
  private estimate(far: Float, phi: Float): Float {
    const along = far.mul(cos(phi)).toVar();
    const front = this.radius.sub(along).toVar();
    const straight = atan(far.mul(sin(phi)), front).toVar();
    const beta = select(
      phi.greaterThan(Math.PI).and(straight.greaterThan(0)),
      straight.sub(TURN),
      straight,
    ).toVar();
    const ring = this.weakRing(along, front);
    const weak = beta
      .add(sqrt(beta.mul(beta).add(ring)))
      .mul(0.5)
      .toVar();
    const near = smoothstep(Math.PI, Math.PI + 1.2, phi)
      .mul(this.edge)
      .mul(this.edge);
    return select(phi.greaterThan(Math.PI), weak.max(0).pow2().add(near).sqrt(), weak);
  }

  /** Four times the square of the angle of the ring of something exactly behind the hole. */
  private weakRing(along: Float, front: Float): Float {
    return along
      .negate()
      .max(0)
      .mul(8)
      .div(this.radius.mul(front.max(1e-9)));
  }

  /** Searches in each pixel the light that arrives from a place. */
  private findPlaces() {
    return Fn(() => {
      const at = uv().mul(vec2(PLACES_WIDTH, PLACES_HEIGHT)).floor().toVar();
      const w = at.x.div(PLACES_WIDTH - 1).toVar();
      const scale = log(this.radius).add(1).toVar();
      const far = exp(scale.mul(w).div(w.oneMinus().max(scale.div(20)))).toVar();
      const phi = at.y
        .div(PLACES_HEIGHT - 1)
        .mul(ANGLES)
        .add(FIRST_ANGLE)
        .toVar();
      const target = far.reciprocal().toVar();
      const farther = (eta: Float) => {
        const values = this.readRay(eta).toVar();
        const eSquared = this.energy(sin(eta).max(1e-6), cos(eta)).toVar();
        const ray = { eSquared, start: values.x, turn: values.y };
        return this.inverseRadius(ray, phi).lessThan(target);
      };
      // Outside of the edge of the shadow, the search follows the logarithm of the distance to it.
      const outside = farther(this.edge.add(FINEST)).not().toVar();
      const low = select(outside, 0, 0).toVar();
      const high = select(outside, 1, this.edge).toVar();
      const angleOf = (x: Float) =>
        select(outside, this.edge.add(exp(x.mul(this.spans.x)).sub(1).mul(FINEST)), x);
      Loop(SEARCH, () => {
        const middle = low.add(high).mul(0.5).toVar();
        If(farther(angleOf(middle).toVar()), () => {
          high.assign(middle);
        }).Else(() => {
          low.assign(middle);
        });
      });
      const eta = angleOf(low.add(high).mul(0.5)).toVar();
      return vec4(eta.sub(this.estimate(far, phi)), 0, 0, 1);
    })();
  }

  /** What `estimate` does not know. */
  private missing(far: Float, phi: Float): Float {
    const distance = log(far.max(1)).toVar();
    const x = distance
      .div(distance.add(log(this.radius)).add(1))
      .clamp(0, 1)
      .mul(PLACES_WIDTH - 1)
      .toVar();
    const y = phi
      .sub(FIRST_ANGLE)
      .div(ANGLES)
      .clamp(0, 1)
      .mul(PLACES_HEIGHT - 1)
      .toVar();
    const i = floor(x)
      .min(PLACES_WIDTH - 2)
      .toVar();
    const j = floor(y)
      .min(PLACES_HEIGHT - 2)
      .toVar();
    const load = (a: number, b: number) =>
      textureLoad(this.places.texture, ivec2(i.toInt().add(a), j.toInt().add(b))).x;
    const fx = x.sub(i).toVar();
    return mix(mix(load(0, 0), load(1, 0), fx), mix(load(0, 1), load(1, 1), fx), y.sub(j));
  }

  /** Angle in the image, from the center of the hole, of something at a distance and an angle. */
  seenAt(far: Float, phi: Float): Float {
    return this.missing(far, phi).add(this.estimate(far, phi));
  }

  /**
   * Place along the light of something, so that what is closer to the camera along the same light
   * always has a smaller one. Without gravity it is the distance to the camera.
   */
  order(inverse: Float, ray: Pick<Ray, 'eSquared' | 'cosine' | 'start' | 'turn'>, phi: Float) {
    const { eSquared, cosine, start, turn } = ray;
    const least = closestOf(eSquared).reciprocal().toVar();
    const leg = (distance: Float) => sqrt(distance.pow2().sub(least.pow2()).max(0));
    const far = inverse.max(1e-7).reciprocal().toVar();
    const mine = leg(this.radius).mul(select(cosine.lessThan(0), -1, 1));
    return mine.add(leg(far).mul(select(start.add(phi).lessThan(turn), -1, 1))).max(1e-3);
  }

  /**
   * The light that arrives from a point, inside of a shader function. `point` is its place from the
   * camera in AU. `image` is 0 for the main image and 1 for the one of the light that goes around the
   * other side, or a condition for that one. `place` is where it is seen, with its place along the light as the distance, and
   * `toEye` the direction of the light when it leaves the point.
   *
   * Everything is calculated from the camera, because a body can be much smaller than the distance to
   * the hole, and those numbers have only seven digits.
   */
  follow(point: Vec3, image: 0 | 1 | Node<'bool'>): Light {
    /** One of two values, chosen here when the image is always the same one. */
    const choose = <T extends Float | Vec3>(main: T, other: T): T =>
      image === 0 ? main : image === 1 ? other : (select(image, other, main) as unknown as T);
    const ex = this.axis;
    const distance = point.length().toVar();
    const direction = point.div(distance).toVar();
    const cosine = dot(direction, ex).negate().toVar();
    const aside = direction.add(ex.mul(cosine)).toVar();
    const sine = aside.length().max(1e-9).toVar();
    const ey = aside.div(sine).toVar();
    const near = distance.div(this.size).toVar();
    const front = near.mul(cosine).toVar();
    const along = this.radius.sub(front).toVar();
    const across = near.mul(sine).toVar();
    const far = vec2(along, across).length().max(1).toVar();
    const angle = atan(across, along).toVar();
    const phi = choose(angle, angle.negate().add(TURN)).toVar();
    const eta = float(0).toVar();
    const seen = vec3(0).toVar();
    const findMain = () => {
      const straight = atan(sine, cosine).toVar();
      const ring = this.weakRing(along, front);
      const bending = ring.div(straight.add(sqrt(straight.mul(straight).add(ring))).mul(2));
      const more = bending.add(this.missing(far, phi)).toVar();
      // The image has few values for what is next to the camera, so this path is corrected once.
      const trust = smoothstep(0.01, 0.02, near.div(this.radius)).toVar();
      If(trust.greaterThan(0).and(phi.lessThan(2.6)), () => {
        const inverseAt = (angle: Float) => {
          const values = this.readRay(angle).toVar();
          const eSquared = this.energy(sin(angle).max(1e-6), cos(angle)).toVar();
          return this.inverseRadius({ eSquared, start: values.x, turn: values.y }, phi);
        };
        const now = straight.add(more).clamp(1e-6, 3.12).toVar();
        const found = inverseAt(now).toVar();
        const nudge = this.edge.mul(NUDGE);
        const slope = inverseAt(now.add(nudge)).sub(found).div(nudge).min(-1e-9);
        const step = far.reciprocal().sub(found).div(slope);
        more.addAssign(step.clamp(this.edge.mul(-0.4), this.edge.mul(0.4)).mul(trust));
      });
      eta.assign(straight.add(more));
      const outwards = ex.mul(sine).add(ey.mul(cosine));
      seen.assign(direction.mul(cos(more)).add(outwards.mul(sin(more))));
    };
    const findOther = () => {
      eta.assign(this.seenAt(far, phi));
      seen.assign(ex.mul(cos(eta).negate()).sub(ey.mul(sin(eta))));
    };
    if (image === 0) findMain();
    else if (image === 1) findOther();
    else If(image, findOther).Else(findMain);
    const values = this.readRay(eta).toVar();
    const eSquared = this.energy(sin(eta).max(1e-6), cos(eta)).toVar();
    const inverse = far.reciprocal().toVar();
    const path = { eSquared, cosine: cos(eta), start: values.x, turn: values.y };
    const before = values.x.add(phi).lessThan(values.y).toVar();
    // On the side of the camera, the difference of two large distances would lose the small ones.
    const least = closestOf(eSquared).reciprocal().toVar();
    const leg = (radius: Float) => sqrt(radius.pow2().sub(least.pow2()).max(0));
    const close = near
      .mul(this.radius.mul(cosine).mul(2).sub(near).max(0))
      .div(leg(this.radius).add(leg(far)).max(1e-6));
    const order = select(
      before.and(path.cosine.greaterThan(0)),
      close,
      this.order(inverse, path, phi),
    )
      .max(near.mul(1e-3))
      .toVar();
    // The angle of the light with the vertical, for someone who does not move there.
    const slant = inverse
      .mul(sqrt(inverse.oneMinus().max(0)))
      .div(sqrt(eSquared))
      .clamp(0, 1)
      .toVar();
    const rise = sqrt(slant.mul(slant).oneMinus())
      .mul(select(before, 1, -1))
      .toVar();
    const [c, s] = [cos(phi).toVar(), sin(phi).toVar()];
    const side = choose(ey, ey.negate()).toVar();
    const upwards = ex.mul(c).add(side.mul(s));
    const onwards = side.mul(c).sub(ex.mul(s));
    return {
      place: this.toCamera(seen).mul(order).mul(this.size).toVar(),
      toEye: upwards.mul(rise).sub(onwards.mul(slant)).toVar(),
      path,
      side,
      phi,
      eta,
      seen,
      beside: upwards.mul(slant).add(onwards.mul(rise)).toVar(),
      outward: ex
        .mul(sin(eta))
        .add(side.mul(cos(eta)))
        .toVar(),
      normal: cross(ex, side).toVar(),
      near,
      far,
    };
  }

  /**
   * How much larger something small is seen next to a place, compared with no gravity: along the
   * circle around the hole, and away from it. The first one is negative when the image is inverted.
   */
  sizeOf({ eta, phi, near, far }: Light): { around: Float; across: Float } {
    // Away from the camera and from the line behind the hole, where the angle changes too fast.
    const second = phi.greaterThan(Math.PI);
    const step = min(near.div(far).mul(0.15), select(second, float(TURN).sub(phi), phi).mul(0.3))
      .clamp(1e-4, 0.03)
      .toVar();
    const here = this.seenAt(far, phi).toVar();
    const turned = this.seenAt(far, phi.add(step.mul(select(second, 1, -1))));
    const moved = this.seenAt(far.mul(step.add(1)), phi);
    // Across the light that leaves the place, both changes add up as the sides of a triangle.
    const sideways = turned.sub(here);
    const outwards = moved.sub(here).mul(far.reciprocal().oneMinus().max(0).sqrt());
    const change = vec2(sideways, outwards).length().div(step.mul(far));
    const sine = sin(phi).toVar();
    const width = far.mul(abs(sine).max(1e-6)).mul(select(sine.lessThan(0), -1, 1));
    // Next to the camera the image has few values, and there light is almost straight.
    const trust = smoothstep(0.15, 0.45, near.div(this.radius));
    return {
      around: sin(eta).mul(near).div(width),
      across: mix(1, near.mul(change), trust.max(select(second, 1, 0))),
    };
  }

  /**
   * A quick look at the light of a point, which decides if it is worth to follow it: about how far
   * it is seen from its place, as an angle, and the light of the second image compared with the
   * first one. Next to the hole, the second value is always 1.
   */
  glance(point: Vec3): { shift: Float; other: Float } {
    const distance = point.length().toVar();
    const near = distance.div(this.size).toVar();
    const cosine = dot(point, this.axis).div(distance).negate().clamp(-1, 1).toVar();
    const sine = sqrt(cosine.mul(cosine).oneMinus()).toVar();
    const front = near.mul(cosine).toVar();
    const along = this.radius.sub(front).toVar();
    const far = vec2(along, near.mul(sine)).length().max(1).toVar();
    const closest = min(far, this.radius.mul(select(cosine.lessThan(0), 1, sine))).max(1);
    const shift = along.div(far).oneMinus().div(closest).add(this.velocity.length());
    // Two images of a point in weak gravity, by its angle compared with the one of the ring.
    const ring = this.weakRing(along, front).max(1e-20);
    const x = atan(sine, cosine).pow2().mul(4).div(ring).max(1e-9).toVar();
    const weak = x
      .add(2)
      .div(sqrt(x.mul(x.add(4))))
      .sub(1)
      .mul(0.5);
    return { shift, other: select(far.lessThan(NEXT_TO_HOLE), 1, weak) };
  }

  /** Part of the light that stays outside of the shadow, for light that went around the hole. */
  outside(direction: Vec3): Float {
    const cosine = dot(this.toRest(direction), this.axis).negate().clamp(-1, 1);
    return smoothstep(this.edge.mul(0.985), this.edge, acos(cosine));
  }

  /**
   * How far a direction is from the one where a place is seen, as a part of its angle from the hole.
   * `point` is relative to the camera, and `second` a condition for the other image.
   */
  missOf(point: Vec3, direction: Vec3, second: Node<'bool'>): Float {
    const near = point.length().div(this.size).toVar();
    const cosine = dot(point, this.axis).div(point.length()).negate().clamp(-1, 1).toVar();
    const along = this.radius.sub(near.mul(cosine)).toVar();
    const across = near.mul(sqrt(cosine.mul(cosine).oneMinus())).toVar();
    const angle = atan(across, along).toVar();
    const phi = select(second, angle.negate().add(TURN), angle).toVar();
    const eta = this.seenAt(vec2(along, across).length().max(1), phi).toVar();
    const seen = acos(dot(this.toRest(direction), this.axis).negate().clamp(-1, 1));
    return abs(seen.div(eta).sub(1));
  }

  /**
   * Part of the light of something that passes the gas around the hole on its way to the camera. The
   * gas is drawn before everything that is transparent, which then hides itself behind it.
   */
  behindGas({ path, side, phi }: Pick<Light, 'path' | 'side' | 'phi'>): Float {
    return Fn(() => {
      const left = float(1).toVar();
      If(this.gasEdge.greaterThan(0), () => {
        const node = cross(this.gasAxis, cross(this.axis, side)).toVar();
        const sine = dot(node, side).toVar();
        const first = atan(abs(sine), dot(node, this.axis).mul(select(sine.lessThan(0), -1, 1)));
        for (const angle of [first.toVar(), first.add(Math.PI).toVar()]) {
          const place = this.inverseRadius(path, angle).max(1e-6).reciprocal().toVar();
          const thick = smoothstep(GAS_START, GAS_START * 1.12, place)
            .mul(smoothstep(this.gasEdge, this.gasEdge.mul(0.7), place))
            .mul(select(angle.lessThan(phi), 1, 0));
          left.mulAssign(thick.oneMinus());
        }
      });
      return left;
    })();
  }

  /** The gas around the hole, up to a distance in horizon radii. Without gas, it is zero. */
  hideBehind(axis: Triple, edge: number): void {
    this.gasAxis.value.set(...axis);
    this.gasEdge.value = edge;
  }

  /** The place of something from the hole: distance in horizon radii, angle around it, and on screen. */
  private locate(point: Vector3) {
    const distance = point.length();
    const cosine = Math.min(Math.max(-point.dot(this.axis.value) / distance, -1), 1);
    const near = distance / this.size.value;
    const along = this.radius.value - near * cosine;
    const across = near * Math.sqrt(1 - cosine * cosine);
    const far = Math.max(Math.hypot(along, across), 1);
    return { near, far, angle: Math.atan2(across, along) };
  }

  /**
   * Moves a point relative to the camera to where its light arrives from, as `follow` does. Returns
   * how much larger things are there, along the circle around the hole and across it.
   */
  see(point: Vector3, image: 0 | 1): { around: number; across: number } {
    const { far, angle, near } = this.locate(point);
    const phi = image === 0 ? angle : TURN - angle;
    const eta = this.paths.find(far, phi);
    const { value: axis } = this.axis;
    const side = point.clone().addScaledVector(axis, -point.dot(axis));
    if (side.lengthSq() < 1e-24 * point.lengthSq()) side.set(-axis.y, axis.x, 0).cross(axis);
    side.setLength(image === 0 ? 1 : -1);
    const step = Math.max(1e-3 * angle, 1e-5);
    const next = this.paths.find(far, image === 0 ? phi + step : phi - step);
    const width = Math.max(near, 1e-9);
    // Sizes on screen compared with the ones without gravity.
    const around = (Math.sin(eta) * width) / Math.max(far * Math.sin(angle), 1e-9);
    const across = (Math.abs(next - eta) * width) / (step * far);
    point.copy(axis).multiplyScalar(-Math.cos(eta)).addScaledVector(side, Math.sin(eta));
    this.aberrate(point);
    point.multiplyScalar(this.paths.order(eta, far, phi) * this.size.value);
    return { around, across };
  }

  /** The same as the function for shaders, for a camera that moves. */
  private aberrate(direction: Vector3): void {
    const { value: velocity } = this.velocity;
    const square = velocity.lengthSq();
    if (square === 0) return;
    const along = velocity.dot(direction);
    const slow = Math.sqrt(1 - square);
    direction
      .multiplyScalar(slow)
      .addScaledVector(velocity, along / (slow + 1) + 1)
      .normalize();
  }

  /** Thickness of the second image of something with this radius, as an angle. */
  secondSize(point: Vector3, radius: number): number {
    const { far, angle } = this.locate(point);
    const wide = Math.min(radius / this.size.value / far, 1);
    const at = (phi: number) => this.paths.find(far, Math.min(Math.max(phi, 0.01), TURN - 0.01));
    return Math.abs(at(TURN - angle - wide) - at(TURN - angle + wide));
  }

  /** True when something is seen at least at this angle from the place where it is. */
  moves(point: Vector3, least: number): boolean {
    return this.velocity.value.length() > least || this.shiftOf(point) > least;
  }

  /** Angle between where something is and where it is seen, in radians. `point` is as in `place`. */
  shiftOf(point: Vector3): number {
    const distance = point.length();
    const cosine = -point.dot(this.axis.value) / distance;
    const near = distance / this.size.value;
    const radius = this.radius.value;
    const along = radius - near * cosine;
    const across = near * Math.sqrt(Math.max(1 - cosine * cosine, 0));
    const angle = Math.atan2(across, along);
    const straight = Math.acos(Math.min(Math.max(cosine, -1), 1));
    // Weak gravity has a formula. Next to the hole, the tables say it.
    const closest = Math.min(Math.hypot(along, across), radius * Math.sin(Math.min(straight, 1.5)));
    if (closest > 1000) return (1 - Math.cos(angle)) / closest;
    return Math.abs(this.paths.find(Math.max(Math.hypot(along, across), 1), angle) - straight);
  }
}

/** Direction of light for an observer that moves with this velocity, from the one at rest. */
function aberrate(direction: Vec3, velocity: Vec3): Vec3 {
  const along = dot(velocity, direction).toVar();
  const slow = dot(velocity, velocity).oneMinus().max(1e-6).sqrt().toVar();
  return direction
    .mul(slow)
    .add(velocity.mul(along.div(slow.add(1)).add(1)))
    .div(along.add(1))
    .normalize();
}
