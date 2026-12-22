/** Text placed over the scene. Elements are used again, so nothing is created for each frame. */
export class Labels {
  private readonly layer = document.createElement('div');
  private readonly elements: { node: HTMLElement; text: string; kind: string }[] = [];
  /** Rectangles already occupied in this frame: left, top, right and bottom. */
  private readonly occupied: [number, number, number, number, string][] = [];
  private count = 0;

  constructor(parent: HTMLElement) {
    this.layer.className = 'labels';
    this.layer.setAttribute('aria-hidden', 'true');
    parent.append(this.layer);
  }

  begin(): void {
    this.count = 0;
    this.occupied.length = 0;
  }

  /**
   * Writes a text to the right of a point, unless another one is already there. The most important
   * texts must therefore come first. Returns whether the text was written.
   */
  add(
    text: string,
    x: number,
    y: number,
    kind: 'body' | 'selected' | 'evident' | 'grid',
    opacity = 1,
  ): boolean {
    const left = x;
    const top = y - 9;
    const right = left + 7 * text.length + 8;
    const bottom = top + 18;
    if (
      this.occupied.some(([l, t, r, b]) => left < r && right > l && top < b && bottom > t) ||
      right < 0 ||
      bottom < 0
    ) {
      return false;
    }
    this.occupied.push([left, top, right, bottom, text]);
    let element = this.elements[this.count];
    if (!element) {
      const node = document.createElement('span');
      this.layer.append(node);
      element = { node, text: '', kind: '' };
      this.elements.push(element);
    }
    this.count += 1;
    if (element.text !== text) element.node.textContent = element.text = text;
    if (element.kind !== kind) element.node.className = element.kind = kind;
    element.node.style.opacity = opacity.toFixed(2);
    element.node.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    return true;
  }

  finish(): void {
    for (let i = this.count; i < this.elements.length; i += 1) {
      const element = this.elements[i];
      if (element) element.node.style.opacity = '0';
    }
  }

  /** Text under a point of the page in the last frame, or null. */
  find(x: number, y: number): string | null {
    const hit = this.occupied.find(([l, t, r, b]) => x >= l && x <= r && y >= t && y <= b);
    return hit?.[4] ?? null;
  }

  dispose(): void {
    this.layer.remove();
  }
}
