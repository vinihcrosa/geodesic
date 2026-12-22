import { useCallback, useEffect, useRef, useState } from 'react';
import type { SimulationClock } from '../sim/clock';
import type { Explorer } from '../universe/explorer';
import type { BodyClock } from '../universe/local-clocks';
import { formatDuration, formatElapsed } from './format';

/** Time between updates of the numbers, in milliseconds. The hands move with the image. */
const REFRESH = 120;

/** What one turn of the hands can mean, in days. */
const TURNS = [
  [1 / 1440, '1 minute'],
  [10 / 1440, '10 minutes'],
  [1 / 24, '1 hour'],
  [0.5, '12 hours'],
  [5, '5 days'],
  [30, '30 days'],
  [365.25, '1 year'],
  [3652.5, '10 years'],
  [36525, '100 years'],
  [365250, '1,000 years'],
] as const;
/** The hand of the distant clock needs more seconds than these for a turn. */
const SHORTEST_TURN = 7;

const LONGEST = TURNS[TURNS.length - 1] ?? TURNS[0];
const chooseTurn = (speed: number) =>
  TURNS.find(([days]) => days > SHORTEST_TURN * speed) ?? LONGEST;

/** The point of a dial at a part of a turn, with the start at the top. */
const point = (part: number, radius: number) =>
  `${(50 + radius * Math.sin(2 * Math.PI * part)).toFixed(3)} ${(50 - radius * Math.cos(2 * Math.PI * part)).toFixed(3)}`;

/** The part of the dial between two hands, as a path. A clock that is one turn behind fills it. */
export function sector(from: number, to: number, radius: number): string {
  const size = Math.min(to - from, 0.99999);
  if (!(size > 0)) return '';
  const large = size > 0.5 ? 1 : 0;
  return `M50 50 L${point(to - size, radius)} A${radius} ${radius} 0 ${large} 1 ${point(to, radius)}Z`;
}

const TICKS = Array.from({ length: 12 }, (_, i) => {
  const [outer, inner] = [44, i % 3 === 0 ? 36 : 40];
  return `M${point(i / 12, outer)} L${point(i / 12, inner)}`;
}).join('');

const rotate = (part: number) => `rotate(${((part % 1) * 360).toFixed(3)} 50 50)`;

/** How a clock compares with the distant one, in words. */
function describeRate({ rate, running }: BodyClock): string {
  if (!running) return 'stopped with its body';
  if (rate < 0.9995) return `runs at ${(100 * rate).toFixed(1)}% speed`;
  const loss = 1 - rate;
  return loss > 0
    ? `loses 1 second in ${formatDuration(1 / loss / 86_400)}`
    : 'runs like the distant one';
}

/** One clock, whose hands move in every image. */
function Dial({
  label,
  time,
  notes,
  turn,
  read,
  stopped = false,
  onRemove,
}: {
  label: string;
  time: string;
  notes: readonly string[];
  /** Days in one turn of the hands. */
  turn: number;
  /** What this clock and the distant one show now, in days. Both are equal in the distant one. */
  read: () => readonly [own: number, distant: number];
  stopped?: boolean;
  onRemove?: () => void;
}) {
  const dial = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let frame = 0;
    const set = (part: string, attribute: string, value: string) =>
      dial.current?.querySelector(part)?.setAttribute(attribute, value);
    const move = () => {
      frame = requestAnimationFrame(move);
      const [own, distant] = read().map((days) => days / turn) as [number, number];
      set('.hand', 'transform', rotate(own));
      set('.other', 'transform', rotate(distant));
      set('.lag', 'd', sector(own, distant, 38));
    };
    move();
    return () => cancelAnimationFrame(frame);
  }, [read, turn]);
  const distant = onRemove === undefined;
  return (
    <li className={distant ? 'distant' : stopped ? 'stopped' : undefined}>
      <svg viewBox="0 0 100 100" aria-hidden="true" ref={dial}>
        <circle cx="50" cy="50" r="47" />
        <path className="lag" />
        <path className="ticks" d={TICKS} />
        {!distant && <line className="other" x1="50" y1="50" x2="50" y2="12" />}
        <line className="hand" x1="50" y1="56" x2="50" y2="12" />
        <circle className="axis" cx="50" cy="50" r="3" />
      </svg>
      <h2>{label}</h2>
      <strong>{time}</strong>
      {notes.map((note) => (
        <span key={note}>{note}</span>
      ))}
      {onRemove && (
        <button
          type="button"
          className="round"
          aria-label={`Remove the clock of ${label}`}
          title="Remove this clock"
          onClick={onRemove}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6.9 5.7 5.1 5.1 5.1-5.1 1.2 1.2-5.1 5.1 5.1 5.1-1.2 1.2-5.1-5.1-5.1 5.1-1.2-1.2 5.1-5.1-5.1-5.1z" />
          </svg>
        </button>
      )}
    </li>
  );
}

const longestOf = (clocks: readonly BodyClock[]) =>
  Math.max(0, ...clocks.map(({ distant }) => distant));

function DistantDial({ explorer, turn, time }: { explorer: Explorer; turn: number; time: string }) {
  const read = useCallback(() => {
    const longest = longestOf(explorer.clocks);
    return [longest, longest] as const;
  }, [explorer]);
  return (
    <Dial
      label="Far away"
      time={time}
      notes={['the time of the simulation']}
      turn={turn}
      read={read}
    />
  );
}

function BodyDial({
  explorer,
  clock,
  longest,
  turn,
}: {
  explorer: Explorer;
  clock: BodyClock;
  longest: number;
  turn: number;
}) {
  const { id, name, own, distant, running } = clock;
  const read = useCallback(() => {
    const now = explorer.clocks.find((one) => one.id === id);
    return [now?.own ?? 0, now?.distant ?? 0] as const;
  }, [explorer, id]);
  return (
    <Dial
      label={name}
      time={formatElapsed(own, longest)}
      notes={[describeRate(clock), `${formatDuration(distant - own)} behind`]}
      turn={turn}
      read={read}
      stopped={!running}
      onRemove={() => explorer.removeClock(id)}
    />
  );
}

/** The clocks of some bodies, next to the one of the simulation. */
export function ClocksPanel({ explorer, clock }: { explorer: Explorer; clock: SimulationClock }) {
  const [clocks, setClocks] = useState(explorer.clocks);
  const [[turn, turnName], setTurn] = useState(() => chooseTurn(clock.state.speed));
  useEffect(() => {
    const timer = setInterval(() => {
      setClocks(explorer.clocks);
      setTurn(chooseTurn(clock.state.speed));
    }, REFRESH);
    return () => clearInterval(timer);
  }, [explorer, clock]);
  if (clocks.length === 0) return null;
  const longest = longestOf(clocks);
  return (
    <section className="clocks" aria-label="Clocks">
      <div className="panel">
        <ul>
          <DistantDial explorer={explorer} turn={turn} time={formatElapsed(longest, longest)} />
          {clocks.map((one) => (
            <BodyDial key={one.id} explorer={explorer} clock={one} longest={longest} turn={turn} />
          ))}
        </ul>
        <p>The simulation shows the time of someone far away, at rest. One turn is {turnName}.</p>
      </div>
    </section>
  );
}
