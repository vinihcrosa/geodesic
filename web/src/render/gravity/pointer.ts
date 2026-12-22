import type { FieldReading } from '../../universe/gravity';
import { formatStrength } from '../../ui/format';

/** Length of the arrow when the attraction goes across the page, in pixels. */
const ARROW = 46;
/** Gravity on the surface of the Earth, in m/s². */
const EARTH = 9.82;

/** How a strength compares with the one that everybody knows. */
export function compareWithEarth(strength: number): string {
  const ratio = strength / EARTH;
  const digits = (value: number) =>
    Number(value.toPrecision(value < 100 ? 2 : 3)).toLocaleString('en');
  if (ratio > 0.95 && ratio < 1.05) return 'The same as on the Earth';
  if (ratio >= 1) return `${digits(ratio)} times stronger than on the Earth`;
  return `${digits(1 / ratio)} times weaker than on the Earth`;
}

/** The strength and the direction of gravity, next to the pointer. */
export class GravityPointer {
  private readonly box = document.createElement('div');
  private readonly arrow: SVGSVGElement;
  private readonly line: SVGPathElement;
  private readonly strength = document.createElement('strong');
  private readonly toward = document.createElement('span');
  private readonly comparison = document.createElement('small');

  constructor(parent: HTMLElement) {
    this.box.className = 'gravity-pointer';
    this.box.hidden = true;
    const name = 'http://www.w3.org/2000/svg';
    this.arrow = document.createElementNS(name, 'svg');
    this.arrow.setAttribute('viewBox', '-60 -60 120 120');
    this.line = document.createElementNS(name, 'path');
    this.arrow.append(this.line);
    const text = document.createElement('p');
    text.append(this.strength, this.toward, this.comparison);
    this.box.append(this.arrow, text);
    parent.append(this.box);
  }

  hide(): void {
    this.box.hidden = true;
  }

  /**
   * Shows the gravity at a point of the page. `across` is the direction of the attraction on the page,
   * to the right and up, and is short when it goes away from the camera or toward it.
   */
  show(
    x: number,
    y: number,
    reading: FieldReading,
    toward: string,
    across: readonly [number, number],
    width: number,
  ): void {
    this.box.hidden = false;
    this.box.classList.toggle('left', x > width - 260);
    this.box.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    const [dx, dy] = [across[0] * ARROW, -across[1] * ARROW];
    const length = Math.hypot(dx, dy);
    const head = Math.min(8, length * 0.6);
    const [ux, uy] = length > 0 ? [dx / length, dy / length] : [0, 0];
    const wing = (side: number) =>
      `${(dx - head * (ux - side * 0.6 * uy)).toFixed(1)} ${(dy - head * (uy + side * 0.6 * ux)).toFixed(1)}`;
    const tip = `${dx.toFixed(1)} ${dy.toFixed(1)}`;
    this.line.setAttribute(
      'd',
      `M-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M0 0L${tip}M${wing(1)}L${tip}L${wing(-1)}`,
    );
    this.strength.textContent = formatStrength(reading.strength);
    this.toward.textContent = toward && ` toward ${toward}`;
    this.comparison.textContent = compareWithEarth(reading.strength);
  }

  dispose(): void {
    this.box.remove();
  }
}
