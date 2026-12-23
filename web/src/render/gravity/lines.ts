import {
  DataTexture,
  DoubleSide,
  FloatType,
  Mesh,
  MeshBasicNodeMaterial,
  NearestFilter,
  NodeMaterial,
  QuadMesh,
  RGBAFormat,
  RenderTarget,
  Vector4,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  float,
  fract,
  instanceIndex,
  int,
  ivec2,
  max,
  positionGeometry,
  pow,
  select,
  smoothstep,
  textureLoad,
  uniform,
  uniformArray,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import type { Lens } from '../lens/lens';
import type { ScreenUniforms } from '../technical/ribbons';
import type { FieldNodes } from './field';
import { rampColor } from './ramp';
import { bendLine, besideShadow, sideOf, stripGeometry, toClip } from './strips';

/** Points of each line. */
const POINTS = 72;
/** Points between two of the ones that the first pass calculates. */
const STRIDE = 8;
/** Bodies that can have lines at the same time. */
const MOST_SOURCES = 48;
/**
 * A place of the surface has a line when at least this part of the pull there goes to the center of
 * the body. Next to a giant planet, a small moon does not have it on every side.
 */
const INWARD = 0.15;
/** Where a line starts, in radii of its body. */
const START = 1.02;
/** Width of a line, in pixels of the page. */
const WIDTH = 1.5;

/** A body whose lines are drawn. */
export interface LineSource {
  /** Identifier that stays while the body exists. */
  readonly id: number;
  /** Lines that it should have. */
  readonly lines: number;
  /** Place relative to the camera, and visible radius, in AU. */
  readonly center: Triple;
  readonly radius: number;
  /** Length of its lines, compared with its radius. */
  readonly reach: number;
  readonly opacity: number;
}

interface Pass {
  readonly material: NodeMaterial;
  readonly target: RenderTarget;
}

/** The rows of the image with the points that belong to a body. */
interface Block {
  readonly slot: number;
  readonly first: number;
  readonly lines: number;
  /** From 0 to 1 when the lines appear. */
  shown: number;
}

/**
 * Lines of the field in space. Each one starts on the surface of a body and goes against the
 * attraction, away from every mass, so all of them end at the body where they started and none
 * crosses another one.
 *
 * Two small passes write the points of every line in an image: one row for each line. They need no
 * compute shader, and their cost does not depend on the size of the page. Each frame runs one of them,
 * so the shape of a line is up to two frames old. Points are relative to the center of their body, so
 * the lines still move with it in every frame.
 */
export class FieldLines {
  readonly mesh: Mesh;
  readonly opacity = uniform(1);
  /** Seconds that move the light along the lines. */
  private readonly clock = uniform(0);
  private readonly room: number;
  private readonly seeds: DataTexture;
  private readonly anchors: RenderTarget;
  private readonly points: RenderTarget;
  private readonly scout = new NodeMaterial();
  private readonly tracer = new NodeMaterial();
  private readonly quad = new QuadMesh(this.scout);
  private readonly material = new MeshBasicNodeMaterial();
  private readonly geometry;
  /** The next frame runs the second pass. */
  private halfway = false;
  /** Other lines exist than in the last frame, so both passes are necessary. */
  private changed = true;
  private readonly blocks = new Map<number, Block>();
  /** Center and radius of each source, and its opacity, reach and visibility. */
  private readonly centers = Array.from({ length: MOST_SOURCES }, () => new Vector4());
  private readonly looks = Array.from({ length: MOST_SOURCES }, () => new Vector4());

  constructor(room: number, field: FieldNodes, screen: ScreenUniforms, lens: Lens | null) {
    this.room = room;
    this.seeds = new DataTexture(new Float32Array(4 * room), 1, room, RGBAFormat, FloatType);
    const create = (width: number) =>
      new RenderTarget(width, room, {
        type: FloatType,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: false,
      });
    this.anchors = create(POINTS / STRIDE);
    this.points = create(POINTS);
    const centers = uniformArray<'vec4'>(this.centers, 'vec4');
    const looks = uniformArray<'vec4'>(this.looks, 'vec4');

    /** The point after some steps, from one that was `begin` steps from the surface. */
    const walk = (
      seed: Node<'vec4'>,
      steps: Node<'int'>,
      start: (surface: Node<'vec3'>) => Node<'vec3'>,
    ) => {
      const source = int(max(seed.w, 0));
      const center = centers.element(source).toVar();
      const growth = pow(looks.element(source).y, 1 / (POINTS - 1)).sub(1);
      const point = start(center.xyz.add(seed.xyz.mul(center.w).mul(START))).toVar();
      const here = field.pull(point).toVar();
      Loop({ start: int(0), end: steps, type: 'int', condition: '<' }, () => {
        // Steps follow the distance to the closest body.
        const step = here.w.mul(growth).toVar();
        const half = point.sub(here.xyz.normalize().mul(step.mul(0.5))).toVar();
        point.subAssign(field.pull(half).xyz.normalize().mul(step));
        here.assign(field.pull(point));
      });
      return vec4(point.sub(center.xyz), field.level(here.xyz.length()));
    };
    // `textureLoad` counts the rows of a rendered image from the top on both interfaces, as `uv` here.
    const row = int(uv().y.mul(room).floor());
    const load = () => textureLoad(this.seeds, ivec2(0, row)).toVar();

    /** 1 where the pull on the surface goes to the center of the body, and -1 where it does not. */
    const inward = (seed: Node<'vec4'>) => {
      const center = centers.element(int(max(seed.w, 0)));
      const pull = field.sample(center.xyz.add(seed.xyz.mul(center.w).mul(START))).xyz;
      return select(pull.normalize().dot(seed.xyz).lessThan(-INWARD), float(1), float(-1));
    };

    // First pass: one of every STRIDE points of each line.
    this.scout.fragmentNode = Fn(() => {
      const seed = load();
      const steps = int(
        uv()
          .x.mul(POINTS / STRIDE)
          .floor(),
      ).mul(STRIDE);
      const line = walk(seed, select(seed.w.lessThan(0), int(0), steps), (surface) => surface);
      return vec4(line.xyz, inward(seed));
    })();
    // Second pass: the others, from the closest of those before them.
    this.tracer.fragmentNode = Fn(() => {
      const seed = load();
      const column = int(uv().x.mul(POINTS).floor()).toVar();
      const before = column.div(STRIDE).toVar();
      const steps = column.sub(before.mul(STRIDE));
      const start = textureLoad(this.anchors.texture, ivec2(before, row)).toVar();
      const line = walk(seed, select(seed.w.lessThan(0), int(0), steps), () =>
        start.xyz.add(centers.element(int(max(seed.w, 0))).xyz),
      );
      // A negative level hides the line.
      return vec4(line.xyz, line.w.max(0.001).mul(start.w));
    })();

    // The lines on the page.
    this.geometry = stripGeometry(POINTS, room);
    const line = int(instanceIndex);
    const column = positionGeometry.x;
    const seed = textureLoad(this.seeds, ivec2(0, line));
    const source = int(max(seed.w, 0));
    const read = (i: Node<'float'>) => {
      const point = textureLoad(this.points.texture, ivec2(int(i.clamp(0, POINTS - 1)), line));
      return point.add(vec4(centers.element(source).xyz, 0));
    };
    const look = varying(looks.element(source));
    const halfWidth = screen.ratio.mul(WIDTH / 2).add(1);
    const { material } = this;
    material.transparent = true;
    material.depthWrite = false;
    material.side = DoubleSide;
    material.forceSinglePass = true;
    const point = read(column);
    const fade = varying(
      Fn(() => {
        const center = centers.element(source).toVar();
        const place = read(column).xyz.toVar();
        // Lines in front of their own body are weaker, so that they do not cover it.
        const along = place.mul(center.xyz.dot(place).div(place.dot(place).max(1e-30)));
        const aside = center.xyz.sub(along).length().div(center.w);
        const front = smoothstep(0.9, 1.25, aside).mul(0.8).add(0.2);
        // Nothing passes next to the camera.
        const near = place.length().div(center.xyz.length());
        return front.mul(smoothstep(0.06, 0.3, near));
      })(),
    );
    const clear = varying(float(1), 'vLineClear');
    const sight = varying(vec3(0, 0, 1), 'vLineSight');
    material.vertexNode = Fn(() => {
      const visible = point.w.greaterThan(0).and(looks.element(source).x.greaterThan(0.004));
      const result = vec4(0, 0, -1, 1).toVar();
      If(visible, () => {
        const here = point.xyz.toVar();
        const before = read(column.sub(1)).xyz.toVar();
        const after = read(column.add(1)).xyz.toVar();
        if (lens) clear.assign(bendLine(lens, before, here, after));
        sight.assign(here);
        const offset = positionGeometry.y.mul(halfWidth);
        result.assign(sideOf(toClip(here).toVar(), toClip(before), toClip(after), offset, screen));
      });
      return result;
    })();
    const part = varying(positionGeometry.x.div(POINTS - 1));
    const side = varying(positionGeometry.y).mul(halfWidth).abs();
    const strength = varying(point.w);
    const phase = varying(float(line).mul(0.618));
    // Lights that fall toward the mass, with a tail behind them.
    const behind = fract(part.mul(look.z).add(phase).add(this.clock)).toVar();
    const light = behind
      .oneMinus()
      .pow(5)
      .mul(smoothstep(0, 0.045, behind));
    const edge = smoothstep(max(halfWidth.sub(1.5), float(0)), halfWidth, side).oneMinus();
    const ends = smoothstep(0, 0.05, part).mul(part.oneMinus().pow(1.25));
    material.colorNode = rampColor(strength).mul(light.mul(1.6).add(0.75));
    material.opacityNode = edge
      .mul(ends)
      .mul(light.mul(0.6).add(strength.mul(0.3)).add(0.24))
      .mul(look.x)
      .mul(fade)
      .mul(clear)
      .mul(lens ? besideShadow(lens, sight) : 1)
      .mul(this.opacity)
      .clamp(0, 1);
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.seeds.image.data?.fill(-1);
    this.seeds.needsUpdate = true;
  }

  /** Decides which rows belong to each body, and traces the lines again. */
  update(renderer: WebGPURenderer, sources: readonly LineSource[], seconds: number, flow: number) {
    this.clock.value = (this.clock.value + flow * seconds) % 1;
    const { blocks } = this;
    const wanted = new Map(sources.map((source) => [source.id, source]));
    for (const [id, block] of blocks) {
      if (wanted.get(id)?.lines !== block.lines) {
        this.write(block, null);
        blocks.delete(id);
      }
    }
    for (const look of this.looks) look.x = 0;
    for (const source of sources) {
      const block = blocks.get(source.id) ?? this.allocate(source);
      if (!block) continue;
      block.shown = Math.min(block.shown + 2.5 * seconds, 1);
      this.centers[block.slot]?.set(...source.center, source.radius);
      this.looks[block.slot]?.set(
        source.opacity * block.shown,
        source.reach,
        Math.max(Math.log2(source.reach) * 0.55, 1.5),
        0,
      );
    }
    this.geometry.instanceCount = Math.max(
      ...[...blocks.values()].map(({ first, lines }) => first + lines),
      0,
    );
    const first = { material: this.scout, target: this.anchors };
    const second = { material: this.tracer, target: this.points };
    if (this.changed) {
      this.trace(renderer, [first, second]);
      this.changed = false;
    } else {
      this.trace(renderer, [this.halfway ? second : first]);
      this.halfway = !this.halfway;
    }
  }

  /**
   * The points of the lines of each source, for the checks: x, y and z relative to the center of the body, and the
   * level of the strength, which is negative for the ones that are hidden.
   */
  async read(renderer: WebGPURenderer): Promise<Map<number, readonly Float32Array[]>> {
    const { points, blocks, room } = this;
    const data = await renderer.readRenderTargetPixelsAsync(points, 0, 0, POINTS, room);
    // WebGPU pads the rows of what it reads.
    const width = data.length / room;
    return new Map(
      [...blocks].map(([id, { first, lines }]) => [
        id,
        Array.from({ length: lines }, (_, i) =>
          Float32Array.from(data.subarray((first + i) * width, (first + i) * width + 4 * POINTS)),
        ),
      ]),
    );
  }

  private trace(renderer: WebGPURenderer, passes: readonly Pass[]): void {
    for (const { material, target } of passes) {
      this.quad.material = material;
      renderer.setRenderTarget(target);
      this.quad.render(renderer);
    }
    renderer.setRenderTarget(null);
  }

  private allocate({ id, lines }: LineSource): Block | null {
    const used = [...this.blocks.values()].sort((a, b) => a.first - b.first);
    const slots = new Set(used.map(({ slot }) => slot));
    const slot = this.centers.findIndex((_, i) => !slots.has(i));
    let first = 0;
    for (const block of used) {
      if (block.first - first >= lines) break;
      first = block.first + block.lines;
    }
    if (slot < 0 || lines <= 0 || first + lines > this.room) return null;
    const block: Block = { slot, first, lines, shown: 0 };
    this.write(block, slot);
    this.blocks.set(id, block);
    return block;
  }

  /** Directions with the same distance between them, or nothing. */
  private write({ first, lines }: Block, slot: number | null): void {
    const { data } = this.seeds.image;
    if (!data) return;
    this.changed = true;
    for (let i = 0; i < lines; i += 1) {
      const height = 1 - (2 * i + 1) / lines;
      const flat = Math.sqrt(1 - height * height);
      const angle = i * Math.PI * (3 - Math.sqrt(5));
      const direction = [flat * Math.cos(angle), flat * Math.sin(angle), height];
      data.set([...direction, slot ?? -1], 4 * (first + i));
    }
    this.seeds.needsUpdate = true;
  }

  dispose(): void {
    this.seeds.dispose();
    this.anchors.dispose();
    this.points.dispose();
    this.scout.dispose();
    this.tracer.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
