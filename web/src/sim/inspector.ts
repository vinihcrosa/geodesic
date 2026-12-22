import type { AsteroidData } from './belt';
import type { BodyReading, Conservation } from './diagnostics';

/** What the interface shows about a scene with physics. */
export interface InspectorState {
  readonly selection: {
    readonly name: string;
    readonly reading: BodyReading;
    /** Origin of the values of an asteroid, or null for the other bodies. */
    readonly asteroid: AsteroidData | null;
    readonly canFocus: boolean;
    readonly focused: boolean;
    /** The body it orbits, with the distance in AU and the relative speed in AU per day. */
    readonly parent: {
      readonly name: string;
      readonly distance: number;
      readonly speed: number;
    } | null;
  } | null;
  readonly conservation: Conservation;
}

/** Connection between a scene and the panel that shows its bodies. */
export interface Inspector {
  /** Bodies with a name, which can be chosen in a list. */
  readonly bodies: readonly {
    readonly index: number;
    readonly name: string;
    readonly parent: string | null;
  }[];
  /** Current values, or null before the first state. */
  readonly read: () => InspectorState | null;
  readonly select: (id: number | null) => void;
  readonly selectIndex: (index: number) => void;
  /** Moves the camera to a massive body and follows it. */
  readonly focus: (id: number) => void;
}
