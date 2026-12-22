import { useEffect, useState } from 'react';
import type { Estimate } from '../sim/belt';
import type { Inspector, InspectorState } from '../sim/inspector';
import { formatDistance, formatMass, formatScientific, formatSpeed } from './format';

/** Time between updates of the numbers, in milliseconds. */
const REFRESH = 100;
/** Points of the energy chart, one for each update. */
const HISTORY = 150;
/** Smallest variation of the chart: below it there is only rounding. */
const SMALLEST_RANGE = 1e-15;
const AXES = ['x', 'y', 'z'] as const;

/** Bodies, selected body and conserved quantities. For diagnostics, not for the final interface. */
export function InspectorPanel({ inspector }: { inspector: Inspector }) {
  const [state, setState] = useState<InspectorState | null>(null);
  const [history, setHistory] = useState<readonly number[]>([]);

  useEffect(() => {
    const timer = setInterval(() => {
      const next = inspector.read();
      setState(next);
      if (next) setHistory((values) => [...values.slice(1 - HISTORY), next.conservation.energy]);
    }, REFRESH);
    const onKey = ({ key }: KeyboardEvent) => {
      if (key === 'Escape') inspector.select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [inspector]);

  if (!state) return null;
  return (
    <aside className="inspector" aria-label="Technical data">
      <SelectionPanel inspector={inspector} selection={state.selection} />
      <ConservationPanel values={state.conservation} history={history} />
    </aside>
  );
}

function SelectionPanel({
  inspector,
  selection,
}: {
  inspector: Inspector;
  selection: InspectorState['selection'];
}) {
  const index = selection
    ? inspector.bodies.find(({ name }) => name === selection.name)?.index
    : undefined;
  return (
    <section>
      <div className="inspector-head">
        <select
          aria-label="Body"
          value={index ?? (selection ? 'other' : '')}
          onChange={({ target }) => {
            if (target.value === '') inspector.select(null);
            else inspector.selectIndex(Number(target.value));
            target.blur();
          }}
        >
          <option value="">Select a body…</option>
          {selection && index === undefined && <option value="other">{selection.name}</option>}
          {inspector.bodies.map(({ index, name, parent }) => (
            <option key={index} value={index}>
              {parent && parent !== 'Sun' ? `\u2003${name}` : name}
            </option>
          ))}
        </select>
        {selection?.canFocus && (
          <button
            type="button"
            disabled={selection.focused}
            onClick={() => inspector.focus(selection.reading.id)}
          >
            {selection.focused ? 'Following' : 'Follow'}
          </button>
        )}
      </div>
      {selection ? (
        <Values selection={selection} />
      ) : (
        <p className="muted">Click a body to see its data. Double-click to follow it.</p>
      )}
    </section>
  );
}

function Values({ selection }: { selection: NonNullable<InspectorState['selection']> }) {
  const { reading, parent, asteroid } = selection;
  const mass = formatMass(reading.mass);
  return (
    <>
      <dl>
        <dt>Mass</dt>
        <dd>
          {mass.kilograms}
          <small>{asteroid ? origin(asteroid.mass) : mass.earths}</small>
        </dd>
        <dt>Radius</dt>
        <dd>
          {reading.radius > 0 ? formatDistance(reading.radius) : 'None, a point'}
          {asteroid && <small>{origin(asteroid.diameter)}</small>}
        </dd>
        <dt>Speed</dt>
        <dd>{formatSpeed(Math.hypot(...reading.velocity))}</dd>
        {AXES.map((axis, i) => (
          <PositionRow key={axis} axis={axis} value={reading.position[i] ?? NaN} />
        ))}
        {parent && (
          <>
            <dt>From {parent.name}</dt>
            <dd>
              {formatDistance(parent.distance)}
              <small>{formatSpeed(parent.speed)}</small>
            </dd>
          </>
        )}
      </dl>
      <button
        type="button"
        className="copy"
        title="Copies the state of the core with every digit, in AU, days and solar masses"
        onClick={() =>
          void navigator.clipboard.writeText(
            JSON.stringify({ name: selection.name, ...reading }, null, 2),
          )
        }
      >
        Copy exact values
      </button>
    </>
  );
}

const origin = ({ measured }: Estimate<unknown>) => (measured ? 'measured' : 'estimated');

function PositionRow({ axis, value }: { axis: string; value: number }) {
  return (
    <>
      <dt>Position {axis}</dt>
      <dd>{value.toFixed(8).replace('-', '−')} AU</dd>
    </>
  );
}

function ConservationPanel({
  values,
  history,
}: {
  values: InspectorState['conservation'];
  history: readonly number[];
}) {
  const rows = [
    ['Energy', values.energy],
    ['Momentum', values.momentum],
    ['Angular momentum', values.angularMomentum],
  ] as const;
  return (
    <section title="Relative changes since the start, for the massive bodies together">
      <h2>Conservation error</h2>
      <Chart values={history} />
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{formatScientific(value, 2)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Recent energy errors around zero, with a scale that adapts to them. */
function Chart({ values }: { values: readonly number[] }) {
  const range = Math.max(...values.map(Math.abs), SMALLEST_RANGE) * 1.15;
  const points = values
    .map((value, i) => {
      const x = ((HISTORY - values.length + i) / (HISTORY - 1)) * 220;
      return `${x.toFixed(1)},${(22 - (value / range) * 21).toFixed(2)}`;
    })
    .join(' ');
  return (
    <svg className="chart" viewBox="0 0 220 44" role="img" aria-label="Recent energy error">
      <line x1="0" x2="220" y1="22" y2="22" />
      <polyline points={points} />
      <text x="0" y="8">
        ±{formatScientific(range, 1)}
      </text>
    </svg>
  );
}
