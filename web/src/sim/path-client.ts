import { CoreConnection } from './client';
import type { PathMessage, PathQuery } from './messages';

/**
 * Asks another worker for paths, so that the simulation on screen never waits. Only the newest
 * question matters: the ones in between are not sent.
 */
export class PathClient {
  /** The newest path, which can still grow, or null. */
  path: PathMessage | null = null;
  /** Answers received, for measurements. */
  answers = 0;
  private readonly core = new CoreConnection();
  private ready = false;
  private serial = 0;
  /** The question without any answer yet. */
  private asked = 0;
  private next: PathQuery | null = null;
  /** Answers to older questions do not count. */
  private oldest = 0;

  constructor() {
    this.core.onMessage = (message) => {
      if (message.type === 'path') this.receive(message);
    };
    this.core.onError = (error) => console.error(error);
    this.core
      .request({ type: 'load', simd: true }, 'ready')
      .then(() => {
        this.ready = true;
        this.send();
      })
      .catch((error: unknown) => console.error(error));
  }

  ask(query: Omit<PathQuery, 'serial'>): void {
    this.serial += 1;
    this.next = { ...query, serial: this.serial };
    if (this.asked === 0) this.send();
  }

  /** Forgets the path, and every question. */
  clear(): void {
    this.oldest = this.serial + 1;
    this.next = null;
    this.path = null;
  }

  dispose(): void {
    this.core.dispose();
  }

  private send(): void {
    if (!this.ready || !this.next) return;
    this.asked = this.next.serial;
    this.core.send({ type: 'path', query: this.next });
    this.next = null;
  }

  private receive(message: PathMessage): void {
    this.answers += 1;
    // While the pointer moves, a path that is a little late is better than none.
    if (message.serial >= this.oldest) this.path = message;
    if (message.serial < this.asked) return;
    this.asked = 0;
    this.send();
  }
}
