import type { WebGPURenderer } from 'three/webgpu';
import type { Triple } from '../../sim/messages';
import { smooth } from '../../smooth';
import { Deformation } from '../../universe/deformation';
import { GravityField, SOURCE_VALUES } from '../../universe/gravity';
import type { GravityControls } from '../../universe/gravity-controls';
import type { World } from '../../universe/world';
import type { Lens } from '../lens/lens';
import type { Stage } from '../stage';
import { FieldNodes } from './field';
import { DeformationNodes, FieldGrid } from './grid';
import { FieldLines, type LineSource } from './lines';
import { FieldPlane } from './plane';

const DEGREE = Math.PI / 180;
/** Lines of a star, of a planet and of a moon, with the first density. */
const LINES = {
  star: 84,
  'black-hole': 84,
  planet: 34,
  'dwarf-planet': 20,
  moon: 14,
  asteroid: 14,
} as const;
/** Length of the lines, in visible radii. In real scale, planets are much smaller than their field. */
const REACH = {
  star: 420,
  'black-hole': 420,
  planet: 34,
  'dwarf-planet': 26,
  moon: 9,
  asteroid: 9,
} as const;
const REAL_REACH = {
  star: 9000,
  'black-hole': 2000,
  planet: 160,
  'dwarf-planet': 80,
  moon: 24,
  asteroid: 24,
} as const;
/** Turns of the light along the lines in each second. */
const FLOW = 0.16;

/** The part of each frame that the views need. */
export interface GravityFrame {
  readonly seconds: number;
  /** Slot of the body in the center. */
  readonly focus: number;
  /** Radius of each body on the page, in pixels. */
  readonly sizeOf: (slot: number) => number;
  /** Without movement along the lines. */
  readonly still: boolean;
}

/** Everything that shows gravity. It is created the first time that the user wants to see it. */
export class GravityViews {
  readonly field: GravityField;
  private readonly world: World;
  private readonly stage: Stage;
  private readonly renderer: WebGPURenderer;
  private readonly controls: GravityControls;
  private readonly nodes: FieldNodes;
  private readonly lines: FieldLines;
  private readonly plane: FieldPlane;
  private readonly deformation = new Deformation();
  private readonly wells: DeformationNodes;
  private readonly grid: FieldGrid;
  private readonly sheet: FieldGrid;
  private ready = false;

  constructor(
    world: World,
    stage: Stage,
    renderer: WebGPURenderer,
    controls: GravityControls,
    /** Most lines at the same time. */
    room: number,
    lens: Lens,
  ) {
    this.world = world;
    this.stage = stage;
    this.renderer = renderer;
    this.controls = controls;
    this.field = new GravityField(world);
    this.nodes = new FieldNodes(this.field.room);
    this.lines = new FieldLines(room, this.nodes, stage.screen, lens);
    this.plane = new FieldPlane(this.nodes, stage.screen);
    // For a moment, a body that disappeared still has its well.
    this.wells = new DeformationNodes(this.field.room + 8);
    this.grid = new FieldGrid('volume', this.nodes, this.wells, stage.screen, lens);
    this.sheet = new FieldGrid('sheet', this.nodes, this.wells, stage.screen, null);
  }

  private get meshes() {
    return [this.plane.mesh, this.sheet.mesh, this.grid.mesh, this.lines.mesh];
  }

  /** Creates the shaders while the page continues. */
  async prepare(): Promise<void> {
    const { meshes } = this;
    for (const mesh of meshes) mesh.visible = false;
    this.stage.scene.add(...meshes);
    await this.stage.warm(...meshes);
    this.ready = true;
  }

  /** The two directions of the plane and its center, in AU. */
  get surface(): Record<'center' | 'right' | 'up' | 'normal', Triple> {
    const { controls, world } = this;
    const angle = controls.get('tilt') * DEGREE;
    const up: Triple = [0, Math.cos(angle), Math.sin(angle)];
    const { center, viewpoint } = world.navigator;
    const height = controls.get('height') * viewpoint.distance;
    const normal: Triple = [0, -up[2], up[1]];
    return {
      center: [center[0], center[1] + height * normal[1], center[2] + height * normal[2]],
      right: [1, 0, 0],
      up,
      normal,
    };
  }

  update(frame: GravityFrame): void {
    const { controls, nodes, field, lines, plane, stage, world } = this;
    const { camera } = stage;
    const visible = this.ready && world.state !== null;
    lines.mesh.visible = visible && controls.has('lines');
    plane.mesh.visible = visible && controls.has('map');
    this.grid.mesh.visible = visible && controls.has('grid');
    this.sheet.mesh.visible = visible && controls.has('sheet');
    if (!this.grid.mesh.visible && !this.sheet.mesh.visible) this.deformation.clear();
    if (!visible || !controls.active) return;
    field.update(camera, stage.pixelAngle);
    nodes.update(field, camera);
    nodes.range.value.set(...controls.range);
    const opacity = controls.get('opacity');
    if (plane.mesh.visible) {
      const { center, right, up } = this.surface;
      const relative = center.map((v, k) => v - (camera[k] ?? 0)) as unknown as Triple;
      plane.opacity.value = opacity;
      plane.place(relative, 1.9 * world.navigator.viewpoint.distance, right, up);
    }
    this.updateGrids(frame);
    if (lines.mesh.visible) {
      lines.opacity.value = opacity;
      lines.update(this.renderer, this.listSources(frame), frame.seconds, frame.still ? 0 : FLOW);
    }
  }

  /** Moves the grid and the sheet to where the bodies are now. */
  private updateGrids({ seconds, focus }: GravityFrame): void {
    const { controls, deformation, field, world, stage, wells } = this;
    const grids = [this.grid, this.sheet].filter(({ mesh }) => mesh.visible);
    if (grids.length === 0) return;
    const idOf = (slot: number) => world.roster.ids[slot] ?? 0;
    const { center, viewpoint } = world.navigator;
    const view = viewpoint.distance;
    deformation.update(field, idOf, { depth: controls.get('depth'), view, seconds });
    wells.update(deformation, stage.camera);
    const place = {
      center,
      origin: deformation.undo(center),
      view,
      body: world.radii[focus] ?? 0,
      level: deformation.sinkOutside(center, view),
      // Twice as many lines would be too many, so the density changes the grid less.
      density: controls.get('density') ** 0.7,
    };
    for (const grid of grids) {
      grid.opacity.value = controls.get('opacity');
      grid.place(stage.camera, place);
    }
  }

  /** The bodies that have lines, from the heaviest one. */
  private listSources({ focus, sizeOf }: GravityFrame): readonly LineSource[] {
    const { field, world, stage, controls } = this;
    const sources: LineSource[] = [];
    const reaches = world.scale.mode === 'real' ? REAL_REACH : REACH;
    const center = world.bodies[focus];
    for (let i = 0; i < field.count; i += 1) {
      const slot = field.slots[i] ?? 0;
      const kind = world.bodies[slot]?.kind ?? 'planet';
      const k = SOURCE_VALUES * i;
      const place = [0, 1, 2].map(
        (axis) => (field.places[k + axis] ?? 0) - (stage.camera[axis] ?? 0),
      );
      const reach = reaches[kind];
      // Lines appear when there is place for them on the page.
      const size = sizeOf(slot);
      const pixels = kind === 'star' ? Infinity : size * Math.min(reach, 12);
      const appear = smooth(9, 30, pixels);
      // The lines of the star would cross the view of another body.
      const aside = kind === 'star' && slot !== focus && center?.kind !== 'star' ? 0.55 : 1;
      sources.push({
        id: world.roster.ids[slot] ?? 0,
        lines: Math.round(LINES[kind] * controls.get('density')),
        center: place as unknown as Triple,
        radius: field.radii[i] ?? 0,
        reach,
        opacity: appear * aside,
      });
    }
    return sources.filter(({ opacity }) => opacity > 0);
  }

  dispose(): void {
    this.stage.scene.remove(...this.meshes);
    this.grid.dispose();
    this.sheet.dispose();
    this.lines.dispose();
    this.plane.dispose();
  }
}
