import type { Navigator } from './navigator';

/** A pointer that moves less than this between press and release is a click, in pixels. */
const CLICK_MOVEMENT = 5;
/** Change of the distance for each pixel of a wheel, and for a pinch on a trackpad. */
const WHEEL_ZOOM = 0.0016;
const PINCH_ZOOM = 0.012;
/** Speeds of the keyboard, for each second. */
const KEY_TURN = 0.75;
const KEY_ZOOM = 1.7;

type Movement = readonly [turnX: number, turnY: number, zoom: number];

/** Keys by their place on the keyboard, so that they work with any language. */
const KEYS: Record<string, Movement> = {
  KeyA: [1, 0, 0],
  KeyD: [-1, 0, 0],
  KeyW: [0, 1, 0],
  KeyS: [0, -1, 0],
  Equal: [0, 0, -1],
  NumpadAdd: [0, 0, -1],
  Minus: [0, 0, 1],
  NumpadSubtract: [0, 0, 1],
};

export interface InputEvents {
  onClick(x: number, y: number): void;
  onDoubleClick(x: number, y: number): void;
  onMove(x: number, y: number): void;
  /** Takes a press of the main button, which then moves something else than the camera. */
  onPress(x: number, y: number): boolean;
  onDrag(x: number, y: number): void;
  onRelease(): void;
  /** A second finger moves the camera, or the system took the pointer. */
  onAbandon(): void;
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('input, select, textarea, [contenteditable], [role=listbox]') !== null
  );
}

/** Connects the mouse, trackpad, touch screen and keyboard to the camera. */
export class CameraInput {
  /** Angle covered by one pixel of the page, in radians. */
  pixelAngle = 0.001;
  private readonly navigator: Navigator;
  private readonly element: HTMLElement;
  private readonly events: InputEvents;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private readonly pressed = new Set<string>();
  private readonly stop = new AbortController();
  private moved = 0;
  /** The pointer that `onPress` took. */
  private taken: { readonly id: number; x: number; y: number } | null = null;

  constructor(element: HTMLElement, navigator: Navigator, events: InputEvents) {
    this.element = element;
    this.navigator = navigator;
    this.events = events;
    const { signal } = this.stop;
    element.addEventListener('pointerdown', this.onPointerDown, { signal });
    element.addEventListener('pointermove', this.onPointerMove, { signal });
    element.addEventListener('pointerup', this.onPointerUp, { signal });
    element.addEventListener('pointercancel', this.onPointerCancel, { signal });
    element.addEventListener('wheel', this.onWheel, { signal, passive: false });
    element.addEventListener('dblclick', (event) => events.onDoubleClick(...this.locate(event)), {
      signal,
    });
    // The right button always moves the camera.
    element.addEventListener('contextmenu', (event) => event.preventDefault(), { signal });
    window.addEventListener('keydown', this.onKeyDown, { signal });
    window.addEventListener('keyup', (event) => this.pressed.delete(event.code), { signal });
    window.addEventListener('blur', () => this.pressed.clear(), { signal });
  }

  /** Applies the keys that are pressed. */
  update(seconds: number): void {
    for (const code of this.pressed) {
      const [x, y, zoom] = KEYS[code] ?? [0, 0, 0];
      // The camera divides movements near a surface, as with the pointer.
      if (x || y) this.navigator.rotate(x * KEY_TURN * seconds * 0.4, y * KEY_TURN * seconds * 0.4);
      if (zoom) this.navigator.zoom(Math.exp(zoom * KEY_ZOOM * seconds));
    }
  }

  dispose(): void {
    this.stop.abort();
  }

  private locate(event: MouseEvent): [number, number] {
    const box = this.element.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    const { button, pointerId: id, clientX: x, clientY: y } = event;
    if (button !== 0 && button !== 2) return;
    if (this.taken) {
      const { taken } = this;
      this.taken = null;
      this.events.onAbandon();
      this.pointers.set(taken.id, { x: taken.x, y: taken.y });
      this.moved = CLICK_MOVEMENT;
    } else if (this.pointers.size === 0) {
      if (button === 0 && this.events.onPress(...this.locate(event))) {
        this.taken = { id, x, y };
        this.element.setPointerCapture(id);
        return;
      }
      // The right button never chooses a body.
      this.moved = button === 2 ? CLICK_MOVEMENT : 0;
    }
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.element.setPointerCapture(event.pointerId);
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (this.taken?.id === event.pointerId) {
      this.taken.x = event.clientX;
      this.taken.y = event.clientY;
      this.events.onDrag(...this.locate(event));
      return;
    }
    const previous = this.pointers.get(event.pointerId);
    if (!previous) {
      this.events.onMove(...this.locate(event));
      return;
    }
    const x = event.clientX - previous.x;
    const y = event.clientY - previous.y;
    this.moved += Math.hypot(x, y);
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.moved < CLICK_MOVEMENT) return;
    if (other) {
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      if (before > 0 && after > 0) this.navigator.zoom(before / after);
    } else {
      this.navigator.rotate(x * this.pixelAngle, y * this.pixelAngle);
    }
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    if (this.taken?.id === event.pointerId) {
      this.taken = null;
      this.events.onRelease();
      return;
    }
    if (!this.pointers.delete(event.pointerId)) return;
    if (this.pointers.size === 0 && this.moved < CLICK_MOVEMENT) {
      this.events.onClick(...this.locate(event));
    }
  };

  private readonly onPointerCancel = (event: PointerEvent) => {
    this.pointers.delete(event.pointerId);
    if (this.taken?.id !== event.pointerId) return;
    this.taken = null;
    this.events.onAbandon();
  };

  private readonly onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    // Browsers send the pinch of a trackpad as a wheel with the control key.
    const speed = event.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM;
    const change = Math.min(Math.max(event.deltaY * lines, -240), 240) * speed;
    if (change !== 0) this.navigator.zoom(Math.exp(change));
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    if (event.code in KEYS) this.pressed.add(event.code);
    if (event.key === 'Escape') this.navigator.interrupt();
  };
}
