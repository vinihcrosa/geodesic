import type {
  BodyChange,
  BodyList,
  HistoryAction,
  Pace,
  StateMessage,
  SystemDescription,
  WorkerCommand,
  WorkerMessage,
} from './messages';
import { isSnapshot, type Snapshot } from './snapshot';
import { Timeline } from './timeline';

type MessageOf<T extends WorkerMessage['type']> = Extract<WorkerMessage, { type: T }>;

/** Buffers in circulation: two on screen and up to three being filled or waiting. */
const BUFFERS = 5;
/** States calculated for each second of real time. */
const STATES_PER_SECOND = 60;
/** Lists of bodies remembered, for states that are still on their way. */
const REMEMBERED_LISTS = 8;

/** Typed connection to the worker that runs the physics core. */
export class CoreConnection {
  onMessage: ((message: WorkerMessage) => void) | null = null;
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
    } else if (this.waiting?.type === message.type) {
      this.waiting.resolve(message);
      this.waiting = null;
    } else {
      this.onMessage?.(message);
    }
  }

  private fail(error: Error): void {
    if (this.waiting) this.waiting.reject(error);
    else this.onError?.(error);
    this.waiting = null;
  }
}

export interface SimulationOptions {
  /** The bodies at the start, or a simulation that was saved. */
  readonly system: SystemDescription | Snapshot;
  /** Simulated days for each second of real time. */
  readonly speed: number;
  /** Uses the build with SIMD instructions. */
  readonly simd?: boolean;
  /** Time that the physics may use for each state, in milliseconds. */
  readonly budget?: number;
  /** Wastes this time in each state, in milliseconds. Only for tests of slow computers. */
  readonly delay?: number;
}

/** A simulation that runs in a worker, seen from the page. */
export class SimulationClient {
  readonly timeline: Timeline;
  /** The physics cannot continue, for example because two massive bodies collided. */
  onStop: ((message: string, time: number) => void) | null = null;
  /** The worker failed and will not send more states. */
  onError: ((error: Error) => void) | null = null;
  /** Buffers created by the worker since the start. */
  buffersCreated = 0;
  private readonly core: CoreConnection;
  private readonly lists = new Map<number, BodyList>();
  private readonly answers = new Map<
    number,
    { resolve: (answer: MessageOf<'continued'>) => void; reject: (error: Error) => void }
  >();
  private pace: Pace;
  private epoch = 0;

  /** Starts a worker and waits until the simulation exists. */
  static async start(options: SimulationOptions): Promise<SimulationClient> {
    const core = new CoreConnection();
    try {
      await core.request({ type: 'load', simd: options.simd ?? true }, 'ready');
      const client = new SimulationClient(core, options);
      await core.request({ type: 'create', system: options.system, pace: client.pace }, 'created');
      for (let i = 0; i < BUFFERS; i += 1) client.recycle(new ArrayBuffer(0));
      return client;
    } catch (error) {
      core.dispose();
      throw error;
    }
  }

  private constructor(core: CoreConnection, options: SimulationOptions) {
    this.core = core;
    this.pace = {
      days: options.speed / STATES_PER_SECOND,
      duration: 1 / STATES_PER_SECOND,
      budget: options.budget ?? 8,
      delay: options.delay ?? 0,
    };
    const { system } = options;
    this.timeline = new Timeline(
      (buffer) => this.recycle(buffer),
      isSnapshot(system) ? system.time : 0,
    );
    core.onMessage = (message) => this.receive(message);
    core.onError = (error) => {
      for (const { reject } of this.answers.values()) reject(error);
      this.answers.clear();
      this.onError?.(error);
    };
  }

  /** Requested speed, in simulated days for each second of real time. */
  get speed(): number {
    return this.pace.days * STATES_PER_SECOND;
  }

  set speed(daysPerSecond: number) {
    this.pace = { ...this.pace, days: daysPerSecond / STATES_PER_SECOND };
    this.continue([]).catch(() => undefined); // Without changes, only `onError` matters.
  }

  /**
   * Adds, changes or removes bodies in the state on screen. Either all the changes are applied or
   * none is. Returns the identifiers of the added bodies.
   */
  async edit(changes: readonly BodyChange[], history?: 'record'): Promise<readonly number[]> {
    return (await this.continue(changes, history)).added;
  }

  /** Reads all of the state on screen. A simulation that starts from it continues like this one. */
  async save(): Promise<Snapshot> {
    const { snapshot } = await this.continue([], undefined, true);
    if (!snapshot) throw new Error('The simulation could not be read');
    return snapshot;
  }

  /** Goes back to the exact state before the last recorded edit, also in time. */
  async undo(): Promise<void> {
    await this.continue([], 'undo');
  }

  /** Goes to the state after the edit that was undone last. */
  async redo(): Promise<void> {
    await this.continue([], 'redo');
  }

  dispose(): void {
    this.core.dispose();
    for (const { reject } of this.answers.values()) reject(new Error('The simulation was closed'));
    this.answers.clear();
  }

  private continue(
    changes: readonly BodyChange[],
    history?: HistoryAction,
    save?: boolean,
  ): Promise<MessageOf<'continued'>> {
    const { latest } = this.timeline;
    if (!latest) return Promise.reject(new Error('The simulation has not started'));
    this.epoch += 1;
    const { epoch } = this;
    this.core.send({
      type: 'continue',
      epoch,
      serial: latest.serial,
      pace: this.pace,
      changes,
      history,
      save,
    });
    this.timeline.discard();
    return new Promise((resolve, reject) => {
      this.answers.set(epoch, { resolve, reject });
    });
  }

  private recycle(buffer: ArrayBuffer): void {
    this.core.send({ type: 'fill', buffer }, [buffer]);
  }

  private receive(message: WorkerMessage): void {
    switch (message.type) {
      case 'state':
        this.receiveState(message);
        break;
      case 'bodies':
        this.lists.set(message.list.version, message.list);
        this.lists.delete(message.list.version - REMEMBERED_LISTS);
        break;
      case 'continued': {
        const answer = this.answers.get(message.epoch);
        this.answers.delete(message.epoch);
        if (message.error === null) answer?.resolve(message);
        else answer?.reject(new Error(message.error));
        break;
      }
      case 'stopped':
        if (message.epoch === this.epoch) this.onStop?.(message.message, message.time);
        break;
    }
  }

  private receiveState(message: StateMessage): void {
    const bodies = this.lists.get(message.bodies);
    this.buffersCreated = message.buffersCreated;
    if (message.epoch !== this.epoch || !bodies) {
      this.recycle(message.buffer); // Calculated before the last change.
      return;
    }
    this.timeline.add({
      epoch: message.epoch,
      serial: message.serial,
      bodies,
      time: message.time,
      duration: message.duration,
      physicsTime: message.physicsTime,
      energy: message.energy,
      warnings: message.warnings,
      momentum: message.momentum,
      angularMomentum: message.angularMomentum,
      collisions: message.collisions,
      clocks: message.clocks,
      disks: message.disks,
      buffer: message.buffer,
      values: new Float64Array(message.buffer),
    });
  }
}
