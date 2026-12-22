import { Vector4, type Data3DTexture, type Node } from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  dot,
  float,
  fwidth,
  int,
  mix,
  smoothstep,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from 'three/tsl';
import { MOST_WOUNDS, type Damage } from '../../universe/aftermath';
import { blackbody } from '../blackbody';
import { readNoise, readWaves } from '../noise-cube';
import { CELLS } from '../noise-values';

/** Temperature of the darkest and of the brightest rock that shines, in kelvin. */
const COOLEST = 900;
const HOTTEST = 1950;
/** Light of the hottest rock. Values over 2.4 also light the image around them. */
const BRIGHTEST = 3.3;
/** Ash, and the rock that is thrown out of a crater. */
const ASH = [0.03, 0.027, 0.025] as const;
const EJECTA = [0.27, 0.235, 0.195] as const;
/** Higher parts of a new crust, with ash and light rock. */
const HIGHLAND = [0.17, 0.135, 0.105] as const;
/** The dark clouds that an impact leaves on a planet of gas. */
const SMOKE = [0.055, 0.04, 0.03] as const;

/** What impacts change on the surface of a world: marks, ash and molten rock. */
export class Wounds {
  /** For each mark: where it is and its radius as an angle, and then its heat, age and a seed. */
  private readonly places = Array.from({ length: MOST_WOUNDS }, () => new Vector4());
  private readonly states = Array.from({ length: MOST_WOUNDS }, () => new Vector4());
  private readonly placeNodes = uniformArray<'vec4'>(this.places, 'vec4');
  private readonly stateNodes = uniformArray<'vec4'>(this.states, 'vec4');
  private readonly count = uniform(0, 'int');
  private readonly melt = uniform(0);
  private readonly ash = uniform(0);
  private readonly fluid = uniform(0);
  /** Where the heat of the whole world comes from, and how far it is. */
  private readonly front = uniform(new Vector4(0, 0, 1, 10));
  private readonly active = uniform(0);

  show(damage: Damage | null): void {
    this.active.value = damage ? 1 : 0;
    if (!damage) {
      this.count.value = 0;
      this.melt.value = this.ash.value = 0;
      return;
    }
    const { wounds, melt, ash, fluid, front } = damage;
    this.count.value = wounds.length;
    this.melt.value = melt;
    this.ash.value = ash;
    this.fluid.value = fluid ? 1 : 0;
    this.front.value.set(...(front?.from ?? ([0, 0, 1] as const)), front?.angle ?? 10);
    wounds.forEach(({ wound, heat, age }, i) => {
      this.places[i]?.set(...wound.direction, wound.angle);
      this.states[i]?.set(heat, age, (wound.born * 7.13) % 10, 0);
    });
  }

  /** Part of the light of a city, a sea or a cloud that is left at a place, from 0 to 1. */
  readonly intact = (direction: Node<'vec3'>): Node<'float'> =>
    Fn(() => {
      const left = float(1).toVar();
      If(this.active.greaterThan(0.5), () => {
        const reached = this.arrival(direction);
        left.assign(this.ash.mul(1.6).min(1).mul(reached).oneMinus());
        Loop({ start: int(0), end: this.count, type: 'int', condition: '<' }, ({ i }) => {
          const place = vec4(this.placeNodes.element(i));
          const apart = direction.sub(place.xyz).length().div(place.w);
          left.mulAssign(smoothstep(1, 2.1, apart));
        });
      });
      return left;
    })();

  /** From 0, where the heat of the world did not arrive yet, to 1. */
  private arrival(direction: Node<'vec3'>): Node<'float'> {
    const apart = direction.sub(this.front.xyz).length().div(2).min(1).asin().mul(2);
    return smoothstep(this.front.w.add(0.12), this.front.w.sub(0.5), apart);
  }

  /**
   * Changes the color of the ground, bends its slope and gives the light of molten rock.
   * `direction` is the place on the surface along the axes of the body.
   */
  apply(
    noise: Data3DTexture,
    direction: Node<'vec3'>,
    albedo: Node<'vec3'> & { assign: (value: Node<'vec3'>) => unknown },
    slope: Node<'vec3'> & { addAssign: (value: Node<'vec3'>) => unknown },
    light: Node<'vec3'> & { assign: (value: Node<'vec3'>) => unknown },
  ): void {
    If(this.active.greaterThan(0.5), () => {
      const wide = readWaves(noise, direction, 3.3).toVar();
      const small = readWaves(noise, direction.add(wide.mul(0.05)), 13).toVar();
      const pixel = fwidth(direction).length().toVar();
      const fine = readWaves(noise, direction, 47)
        .x.mul(smoothstep(0.02, 0.006, pixel))
        .toVar();
      const rough = wide.x.mul(0.55).add(small.x.mul(0.35)).add(fine.mul(0.22)).toVar();

      const heat = float(0).toVar();
      const ash = float(0).toVar();
      const ejecta = float(0).toVar();
      const reached = this.arrival(direction).toVar();
      // Even an ocean of molten rock has colder areas.
      heat.assign(this.melt.mul(0.84).mul(reached));
      // Ash does not cover everything at once.
      const bare = this.ash.mul(-0.95).add(0.8);
      ash.assign(
        smoothstep(bare, bare.add(0.3), rough.mul(0.45).add(0.5))
          .mul(smoothstep(0, 0.08, this.ash))
          .mul(reached),
      );

      Loop({ start: int(0), end: this.count, type: 'int', condition: '<' }, ({ i }) => {
        const place = vec4(this.placeNodes.element(i)).toVar();
        const state = vec4(this.stateNodes.element(i)).toVar();
        const offset = direction.sub(place.xyz).toVar();
        const apart = offset.length().div(place.w).toVar();
        If(apart.lessThan(4.5), () => {
          // Rays of ejecta: noise that only changes around the center.
          const around = offset.div(offset.length().max(1e-5)).toVar();
          const ray = readWaves(noise, around.add(state.z), 5).x.mul(0.6).add(0.45).toVar();
          const edge = apart.add(rough.mul(0.2)).add(ray.mul(0.1)).toVar();
          const inside = smoothstep(1.08, 0.8, edge).toVar();
          // The front of the hot dust leaves the center at the start.
          const spread = state.y.mul(1.7).add(0.25);
          const blanket = smoothstep(4.2, 0.9, edge.add(ray.oneMinus().mul(1.1)))
            .mul(smoothstep(spread.add(0.4), spread, apart))
            .toVar();
          ejecta.assign(ejecta.max(blanket.mul(0.85)));
          ash.assign(ash.max(inside.mul(0.92)));
          const hot = state.x.mul(smoothstep(1.35, 0.25, edge).add(blanket.mul(0.24).mul(state.x)));
          heat.assign(heat.max(hot));
          // A bowl with a raised edge. Molten rock fills the largest ones.
          const solid = smoothstep(0.75, 0.2, state.x.max(place.w.mul(1.4))).mul(
            this.fluid.oneMinus(),
          );
          const wall = apart
            .mul(smoothstep(1.02, 0.86, edge))
            .mul(0.9)
            .sub(smoothstep(0.95, 1.06, edge).mul(edge.sub(1).max(0).mul(-3.5).exp()).mul(0.75));
          slope.addAssign(around.mul(wall.mul(solid).negate()));
        });
      });

      const thrown = mix(vec3(...EJECTA), vec3(...SMOKE), this.fluid).mul(small.y.mul(0.35).add(1));
      // New crust is a mosaic: dark plains of basalt, and higher and lighter ground.
      const high = smoothstep(-0.12, 0.3, wide.y.add(small.x.mul(0.55)).add(fine.mul(0.3)));
      const crust = mix(vec3(...ASH), vec3(...HIGHLAND), high);
      const burnt = mix(crust, vec3(...SMOKE), this.fluid).mul(rough.mul(0.8).add(1.1));
      albedo.assign(mix(albedo, thrown, ejecta.mul(small.z.mul(0.3).add(0.75)).clamp(0, 1)));
      albedo.assign(mix(albedo, burnt, ash.mul(rough.mul(0.25).add(1)).clamp(0, 0.97)));

      // The surface gets a crust, which breaks in plates. The rock between them stays hot longer.
      const plates = readNoise(noise, direction.add(small.mul(0.035)), 7.5 / CELLS).r;
      const cracks = smoothstep(0.42, 0.78, plates).toVar();
      const shown = heat
        .mul(1.6)
        .sub(0.62)
        .add(rough.mul(0.62))
        .add(cracks.mul(0.42))
        .clamp(0, 1)
        .mul(smoothstep(0.01, 0.16, heat))
        .toVar();
      // The gas of a giant planet covers its own heat soon.
      shown.mulAssign(this.fluid.mul(0.45).oneMinus());
      const color = blackbody(mix(COOLEST, HOTTEST, shown)).xyz;
      light.assign(
        color
          .mul(shown.pow(1.9))
          .mul(BRIGHTEST)
          .add(vec3(0.012, 0.002, 0).mul(heat)),
      );
      // Fine relief of the new crust.
      slope.addAssign(
        small
          .sub(direction.mul(dot(small, direction)))
          .mul(ash.mul(0.5).mul(this.fluid.oneMinus())),
      );
    });
  }
}
