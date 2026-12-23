import {
  AddEquation,
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Vector3,
  Vector4,
  type Data3DTexture,
  type Node,
  type UniformNode,
} from 'three/webgpu';
import {
  Fn,
  If,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  cross,
  dot,
  float,
  mix,
  positionGeometry,
  sin,
  smoothstep,
  step,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import { MOST_BLASTS, type Blast } from '../../universe/aftermath';
import { blackbody } from '../blackbody';
import type { Lens } from '../lens/lens';
import { addCopy, bendSmall, isCopy, showCopy } from '../lens/small';
import { readNoise } from '../noise-cube';
import { KIND, PARTICLE_VALUES, createBurst, particlesOf } from './burst';

/** Gravity on screen, in radii per second squared, and seconds that air or dust needs to stop. */
const GRAVITY = 0.34;
/** Light of the star on dust. */
const LIGHT = 1.5;
/** Brightness of the hottest sparks and of a flash. */
const SPARK = 9;
const FLASH = 13;
/** How long the trail of a spark is, in seconds of its motion. */
const TRAIL = 0.07;

/** Where the body of an impact is now. */
export interface Anchor {
  /** Relative to the camera, and its visible radius, in AU. */
  readonly center: Triple;
  readonly radius: number;
  /** Axis and angle of the turn of the ground since the impact. */
  readonly turn?: readonly [...Triple, number];
}

export interface ImpactOptions {
  /** Most particles at the same time, from the quality level. */
  readonly budget: number;
  readonly star: UniformNode<'vec3', Vector3>;
  readonly starColor: UniformNode<'vec3', Vector3>;
  readonly pixelAngle: UniformNode<'float', number>;
  readonly noise: Data3DTexture;
  readonly lens: Lens;
}

/**
 * The light, sparks and dust of impacts. The graphics card moves the particles: each one is written
 * once, in the place of the oldest one, so there are never more than the quality level allows.
 */
export class ImpactScene {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly lens: Lens;
  /** Weakens flashes, for people who are sensitive to them. */
  readonly calm = uniform(1);
  /** The most particles at the same time. */
  readonly budget: number;
  /** Time of the animation when each particle ends. */
  private readonly ends: Float64Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private next = 0;
  private readonly now = uniform(0);
  /** For each impact: its place and radius, and then its start, angle of its disk and visibility. */
  private readonly centers = Array.from({ length: MOST_BLASTS }, () => new Vector4());
  private readonly states = Array.from({ length: MOST_BLASTS }, () => new Vector4());
  /** Axis and angle of the turn of the ground. */
  private readonly turns = Array.from({ length: MOST_BLASTS }, () => new Vector4(0, 0, 1, 0));
  private readonly slots: (Blast | null)[] = Array.from({ length: MOST_BLASTS }, () => null);
  /** Time of the animation when each particle ends, to know when there is nothing to draw. */
  private last = 0;

  constructor(options: ImpactOptions) {
    const { budget, lens } = options;
    this.lens = lens;
    this.budget = budget;
    this.ends = new Float64Array(budget);
    const plane = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.getIndex());
    geometry.setAttribute('position', plane.getAttribute('position'));
    addCopy(geometry, ['position']);
    this.buffer = new InstancedInterleavedBuffer(
      new Float32Array(budget * PARTICLE_VALUES),
      PARTICLE_VALUES,
    );
    this.buffer.setUsage(DynamicDrawUsage);
    ['start', 'motion', 'nature', 'extra'].forEach((name, k) => {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, 4 * k));
    });
    geometry.instanceCount = budget;
    this.mesh = new Mesh(geometry, this.createMaterial(options));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /**
   * `find` says where the body of an impact is, or null when it is unknown. `turn` is the angle that
   * something has made since the impact in an orbit at one radius from its center.
   */
  update(
    now: number,
    blasts: readonly Blast[],
    find: (blast: Blast) => Anchor | null,
    turn: (blast: Blast) => number,
  ): void {
    const { slots, states, centers } = this;
    this.now.value = now;
    showCopy(this.mesh.geometry, this.lens.on.value === 1);
    slots.forEach((blast, i) => {
      if (!blast || blasts.includes(blast)) return;
      slots[i] = null;
      states[i]?.set(0, 0, 0, 0);
    });
    for (const blast of blasts) {
      let slot = slots.indexOf(blast);
      if (slot < 0) {
        slot = slots.indexOf(null);
        if (slot < 0) continue;
        slots[slot] = blast;
        this.write(blast, slot);
      }
      const anchor = find(blast);
      if (anchor) centers[slot]?.set(...anchor.center, anchor.radius);
      if (anchor) this.turns[slot]?.set(...(anchor.turn ?? ([0, 0, 1, 0] as const)));
      states[slot]?.set(blast.born, turn(blast), centers[slot]?.w ? 1 : 0, 0);
    }
    this.mesh.visible = blasts.length > 0 && now < this.last;
  }

  private write(blast: Blast, slot: number): void {
    const count = particlesOf(blast, this.budget);
    const { array } = this.buffer;
    this.buffer.clearUpdateRanges();
    const add = (from: number, size: number) => {
      if (size > 0) this.buffer.addUpdateRange(from * PARTICLE_VALUES, size * PARTICLE_VALUES);
    };
    createBurst(blast, count).forEach((particle, i) => {
      const index = (this.next + i) % this.budget;
      const at = index * PARTICLE_VALUES;
      const { start, size, velocity, life, delay, temperature, density, kind } = particle;
      const born = blast.born + delay;
      array.set([...start, size, ...velocity, life, slot, born, temperature, density, kind], at);
      array[at + 13] = (i * 0.618034) % 1;
      this.ends[index] = born + life;
      this.last = Math.max(this.last, born + life);
    });
    // Another impact in the same frame has other ranges, so everything is uploaded once.
    this.pending.push([this.next, count]);
    for (const [from, size] of this.pending) {
      const first = Math.min(size, this.budget - from);
      add(from, first);
      add(0, size - first);
    }
    this.next = (this.next + count) % this.budget;
    this.buffer.needsUpdate = true;
  }

  private readonly pending: (readonly [number, number])[] = [];

  /** Particles that did not end yet. */
  get alive(): number {
    return this.ends.reduce((sum, end) => sum + (end > this.now.value ? 1 : 0), 0);
  }

  /** The changes reached the graphics card. */
  finish(): void {
    this.pending.length = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private createMaterial({ star, starColor, pixelAngle, noise, lens }: ImpactOptions) {
    const material = new MeshBasicNodeMaterial();
    material.transparent = true;
    material.depthWrite = false;
    // Light is added, and dust also hides what is behind it.
    material.blending = CustomBlending;
    material.blendEquation = AddEquation;
    material.blendSrc = OneFactor;
    material.blendDst = OneMinusSrcAlphaFactor;

    const start = attribute<'vec4'>('start', 'vec4');
    const motion = attribute<'vec4'>('motion', 'vec4');
    const nature = attribute<'vec4'>('nature', 'vec4');
    const extra = attribute<'vec4'>('extra', 'vec4');
    const kind = extra.x;
    const is = (value: number) => step(value - 0.5, kind).mul(step(kind, value + 0.5));
    const slot = nature.x.add(0.5).toInt();
    const center = vec4(uniformArray<'vec4'>(this.centers, 'vec4').element(slot));
    const state = vec4(uniformArray<'vec4'>(this.states, 'vec4').element(slot));

    const turned = vec4(uniformArray<'vec4'>(this.turns, 'vec4').element(slot));
    /** Turns a vector around an axis. */
    const rotate = (v: Node<'vec3'>, axis: Node<'vec3'>, angle: Node<'float'>) =>
      v
        .mul(cos(angle))
        .add(cross(axis, v).mul(sin(angle)))
        .add(axis.mul(dot(axis, v)).mul(cos(angle).oneMinus()));

    const corner = positionGeometry.xy;
    const vLight = varying(vec4(0), 'impactLight');
    const vShape = varying(vec4(0), 'impactShape');
    const vPlace = varying(vec4(0), 'impactPlace');

    material.vertexNode = Fn(() => {
      const age = this.now.sub(nature.y).toVar();
      const life = motion.w;
      const part = age.div(life).toVar();
      const alive = step(0, age)
        .mul(step(part, 1))
        .mul(state.z)
        // A particle of another impact, which had this place before.
        .mul(step(state.x.sub(0.001), nature.y))
        .toVar();
      const spark = is(KIND.spark).toVar();
      const a = is(KIND.dust).toVar();
      const b = is(KIND.flash).toVar();
      const c = is(KIND.disk).toVar();

      // Dust loses its speed, and sparks fall back.
      const slowed = mix(age, age.mul(-0.32).exp().oneMinus().div(0.32), a);
      const fall = spark.mul(GRAVITY).add(a.mul(GRAVITY * 0.05));
      const up = start.xyz.normalize();
      const flying = start.xyz
        .add(motion.xyz.mul(slowed))
        .sub(up.mul(fall.mul(age).mul(age).mul(0.5)))
        .toVar();
      // The inner part of a disk turns faster.
      const radius = start.xyz.length();
      const angle = state.y.div(radius.pow(1.5)).toVar();
      const orbiting = rotate(start.xyz, motion.xyz, angle);
      const place = rotate(mix(flying, orbiting, c), turned.xyz, turned.w).toVar();
      const speed = rotate(
        mix(motion.xyz.sub(up.mul(fall.mul(age))), vec3(0), c.add(a).min(1)),
        turned.xyz,
        turned.w,
      ).toVar();
      // What falls into the ground is gone.
      alive.mulAssign(mix(1, smoothstep(0.97, 1.0, place.length()), spark));

      const world = center.xyz.add(place.mul(center.w)).toVar();
      const distance = world.length().toVar();
      const grown = start.w
        .mul(mix(1, part.max(0).sqrt().mul(2.2).add(0.7), a))
        .mul(mix(1, part.max(0).mul(0.8).add(1), c))
        .mul(mix(1, part.max(0).sqrt().mul(0.6).add(0.75), b))
        .mul(center.w)
        .toVar();
      // A spark is never thinner than a pixel, and then it has less light instead.
      const thinnest = distance.mul(pixelAngle).mul(0.75);
      const drawn = mix(grown, grown.max(thinnest), spark).toVar();
      const thin = grown.div(drawn).pow(1.3).toVar();

      const image = bendSmall(lens, pixelAngle, world, drawn, isCopy());
      const flow = cameraViewMatrix.mul(vec4(speed.mul(center.w), 0)).xy.toVar();
      const streak = flow.length().mul(TRAIL).toVar();
      const seed = extra.y.mul(6.283);
      const spin = vec2(cos(seed), sin(seed));
      const ahead = mix(
        spin,
        flow.div(flow.length().max(1e-20)),
        spark.mul(step(1e-20, flow.length())),
      ).toVar();
      const beside = vec2(ahead.y.negate(), ahead.x);
      const long = drawn.add(streak.mul(spark));
      const offset = ahead.mul(corner.x.mul(long)).add(beside.mul(corner.y.mul(drawn)));
      // Next to the camera, a cloud would only cover everything.
      const near = smoothstep(0.6, 2.5, distance.div(drawn.max(1e-20)));
      const clip = cameraProjectionMatrix
        .mul(cameraViewMatrix.mul(vec4(image.place.add(image.warp(offset.mul(alive))), 1)))
        .toVar();

      const heat = nature.z;
      const cooling = mix(part.mul(0.62).oneMinus(), age.mul(-0.33).exp(), a);
      const temperature = heat
        .mul(1000)
        .mul(mix(cooling, part.mul(-1.5).exp(), c))
        .toVar();
      const glow = blackbody(temperature.max(850)).xyz.toVar();
      const strength = temperature.sub(700).max(0).div(2600).pow(2).toVar();
      const ending = smoothstep(1, 0.55, part);
      const opening = smoothstep(0, mix(0.02, 0.12, a.add(c)), part);

      // Light of the star, and the shadow of the body.
      const toStar = star.sub(world).normalize().toVar();
      const along = dot(place, toStar).toVar();
      const across = place.sub(toStar.mul(along)).length();
      const shade = mix(1, smoothstep(0.9, 1.08, across), step(along, 0));
      const phase = dot(toStar, image.toEye.negate()).mul(0.25).add(0.75);
      const lit = starColor.mul(shade.mul(phase).mul(LIGHT).add(0.01));

      const alpha = nature.w.mul(ending).mul(opening).mul(near).mul(a.add(c).add(spark)).toVar();
      const dusty = vec3(0.24, 0.195, 0.155)
        .mul(lit)
        .add(glow.mul(strength).mul(mix(2.6, 1.7, c)))
        .mul(alpha);
      const sparkling = glow.mul(strength.mul(SPARK).mul(ending).mul(thin)).mul(step(0.01, heat));
      const burst = part
        .oneMinus()
        .max(0)
        .pow(2.6)
        .mul(smoothstep(0, 0.03, part));
      const flashing = glow.mul(burst).mul(FLASH).mul(this.calm).mul(near);
      vLight.assign(
        vec4(
          dusty
            .mul(a.add(c))
            .add(mix(dusty, sparkling, step(0.01, heat)).mul(spark))
            .add(flashing.mul(b)),
          alpha,
        ).mul(image.clear),
      );
      vShape.assign(vec4(corner, kind, extra.y));
      // How far each point of a cloud is towards the star, which makes one side darker.
      const starSide = cameraViewMatrix.mul(vec4(toStar, 0)).xy;
      vPlace.assign(vec4(dot(offset.div(drawn.max(1e-20)), starSide), 0, 0, part));
      return clip;
    })();

    const image = Fn(() => {
      const from = vShape.xy;
      const apart = from.length().toVar();
      const kindOf = vShape.z;
      const color = vec4(0).toVar();
      If(kindOf.lessThan(0.5), () => {
        const width = smoothstep(1, 0, apart);
        color.assign(vLight.mul(width.mul(width)));
      })
        .ElseIf(kindOf.greaterThan(1.5).and(kindOf.lessThan(2.5)), () => {
          // A bright center with light that falls as the square of the distance.
          const fall = float(0.012)
            .div(apart.mul(apart).add(0.012))
            .mul(smoothstep(1, 0.05, apart));
          color.assign(vec4(vLight.rgb.mul(fall), 0));
        })
        .Else(() => {
          const seed = vShape.w;
          const at = vec3(from.mul(0.16), vPlace.w.mul(0.09).add(seed)).add(
            vec3(seed.mul(7.1), seed.mul(3.3), 0),
          );
          const wide = readNoise(noise, at, 1).toVar();
          const fine = readNoise(noise, at.add(wide.yzw.mul(0.02)), 3).toVar();
          const cloud = wide.y.mul(0.6).add(fine.z.mul(0.4)).toVar();
          const thick = smoothstep(0.95, 0.05, apart.add(cloud.mul(0.75)))
            .mul(cloud.mul(1.5).add(0.6).clamp(0.05, 1.5))
            .toVar();
          // The thick parts and the side away from the star are darker.
          const side = vPlace.x.mul(0.55).add(wide.z.mul(0.5)).add(0.62).clamp(0.12, 1.25);
          color.assign(vec4(vLight.rgb.mul(side), vLight.a).mul(thick));
        });
      return color;
    })().toVar();
    material.colorNode = image.rgb;
    material.opacityNode = image.a;
    return material;
  }
}
