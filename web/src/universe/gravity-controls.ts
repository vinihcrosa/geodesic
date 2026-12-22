import { STRENGTH_RANGE } from './gravity';

/** The views of the gravity field. They can be combined. */
export const GRAVITY_VIEWS = ['grid', 'sheet', 'lines', 'map'] as const;
export type GravityView = (typeof GRAVITY_VIEWS)[number];

/** What the user can adjust, with its limits and its first value. */
export const GRAVITY_SETTINGS = {
  /** How far the masses pull the grid, compared with the first value. */
  depth: { from: 0.3, to: 1.7, start: 1 },
  /** Lines around each body and of the grid, compared with the first value. */
  density: { from: 0.4, to: 1.6, start: 1 },
  opacity: { from: 0.2, to: 1.8, start: 1 },
  /** Moves the scale of colors, as a power of ten. */
  range: { from: -3, to: 3, start: 0 },
  /** Height of the plane over the body in the center, compared with the distance of the camera. */
  height: { from: -0.6, to: 0.6, start: 0 },
  /** Angle between the plane and the one of the orbits, in degrees. */
  tilt: { from: -90, to: 90, start: 0 },
} as const;
export type GravitySetting = keyof typeof GRAVITY_SETTINGS;

const SETTING_NAMES = Object.keys(GRAVITY_SETTINGS) as GravitySetting[];

/** Which views of the field are visible, and how. They never change the simulation. */
export class GravityControls {
  private readonly shown = new Set<GravityView>();
  /** The last ones, which the button of the interface shows again. */
  private latest: readonly GravityView[] = ['grid'];
  private readonly values = new Map<GravitySetting, number>();

  /** Reads the views of a page address, such as `lines,map`. */
  constructor(text?: string | null) {
    const wanted = (text ?? '').split(',');
    for (const view of GRAVITY_VIEWS) if (wanted.includes(view)) this.shown.add(view);
    if (this.active) this.latest = [...this.shown];
  }

  /** True when there is something to see. */
  get active(): boolean {
    return this.shown.size > 0;
  }

  has(view: GravityView): boolean {
    return this.shown.has(view);
  }

  show(view: GravityView, visible: boolean): void {
    if (visible) this.shown.add(view);
    else this.shown.delete(view);
    if (this.active) this.latest = [...this.shown];
  }

  /** Hides everything, or shows again what was visible before. */
  toggle(): void {
    const { active } = this;
    const { latest } = this;
    for (const view of latest) this.show(view, !active);
    this.latest = latest;
  }

  /** For the page address. */
  get text(): string {
    return GRAVITY_VIEWS.filter((view) => this.shown.has(view)).join(',');
  }

  get(setting: GravitySetting): number {
    return this.values.get(setting) ?? GRAVITY_SETTINGS[setting].start;
  }

  set(setting: GravitySetting, value: number): void {
    const { from, to } = GRAVITY_SETTINGS[setting];
    this.values.set(setting, Math.min(Math.max(value, from), to));
  }

  get adjusted(): boolean {
    return SETTING_NAMES.some((name) => this.get(name) !== GRAVITY_SETTINGS[name].start);
  }

  reset(): void {
    this.values.clear();
  }

  /** Strengths at the two ends of the colors, as powers of ten in m/s². */
  get range(): readonly [number, number] {
    const [from, to] = STRENGTH_RANGE;
    const shift = this.get('range');
    return [from + shift, to + shift];
  }
}
