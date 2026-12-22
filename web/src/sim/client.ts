import type { WorkerCommand, WorkerMessage } from './messages';

export type Snapshot = Extract<WorkerMessage, { type: 'snapshot' }>;
type MessageOf<T extends WorkerMessage['type']> = Extract<WorkerMessage, { type: T }>;

/** Typed connection to the worker that runs the physics core. */
export class CoreConnection {
  onSnapshot: ((snapshot: Snapshot) => void) | null = null;
  onError: ((error: Error) => void) | null = null;
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), {
    type: 'module',
  });
  private waiting: {
    type: WorkerMessage['type'];
    resolve: (message: WorkerMessage) => void;
    reject: (error: Error) => void;
  } | null = null;

  constructor() {
    this.worker.onmessage = (event: MessageEvent<WorkerMessage>) => this.receive(event.data);
    this.worker.onerror = (event) => this.fail(new Error(event.message || 'The worker failed'));
  }

  send(command: WorkerCommand, transfer: Transferable[] = []): void {
    this.worker.postMessage(command, transfer);
  }

  /** Sends a command and waits for the answer. Only one request can wait at a time. */
  request<T extends WorkerMessage['type']>(command: WorkerCommand, answer: T) {
    return new Promise<MessageOf<T>>((resolve, reject) => {
      this.waiting = {
        type: answer,
        resolve: resolve as (message: WorkerMessage) => void,
        reject,
      };
      this.send(command);
    });
  }

  dispose(): void {
    this.worker.terminate();
  }

  private receive(message: WorkerMessage): void {
    if (message.type === 'error') {
      this.fail(new Error(message.message));
    } else if (message.type === 'snapshot') {
      this.onSnapshot?.(message);
    } else if (this.waiting?.type === message.type) {
      this.waiting.resolve(message);
      this.waiting = null;
    }
  }

  private fail(error: Error): void {
    if (this.waiting) this.waiting.reject(error);
    else this.onError?.(error);
    this.waiting = null;
  }
}
