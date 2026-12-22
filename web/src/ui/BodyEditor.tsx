import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { horizonRadius } from '../sim/core';
import type { Triple } from '../sim/messages';
import type { Explorer } from '../universe/explorer';
import type { BodyDraft, EditableField } from '../universe/workshop';
import { MASS_LIMIT } from '../universe/world';
import { formatDistance, formatDuration, formatMass, formatSpeed } from './format';
import {
  ASTRONOMICAL_UNIT,
  KILOMETERS_PER_SECOND,
  MASS_UNITS,
  RADIUS_UNITS,
  THOUSAND_KILOMETERS,
  chooseUnit,
  compareMass,
  compareRadius,
  parseNumber,
  writeNumber,
  writePart,
  type Unit,
} from './units';

/** Time between readings of the body, which other actions can change too, in milliseconds. */
const REFRESH = 150;
/** Closer than this to its reference, a place is written in thousands of kilometers. In AU. */
const NEAR = 0.1;
const AXES = ['x', 'y', 'z'] as const;
const KILOGRAMS_PER_SUN = 1.988_41e30;
const METERS_PER_AU = 149_597_870_700;

/** Follows the values of a body while the panel is open. */
function useDraft(explorer: Explorer, index: number): [BodyDraft | null, () => void] {
  const { workshop } = explorer;
  const [draft, setDraft] = useState(() => workshop.read(index));
  const read = useCallback(() => {
    const next = workshop.read(index);
    // Between two places of the list, the last values are still the ones of the body.
    setDraft((last) => (!next || JSON.stringify(last) === JSON.stringify(next) ? last : next));
  }, [workshop, index]);
  useEffect(() => {
    const timer = setInterval(read, REFRESH);
    return () => clearInterval(timer);
  }, [read]);
  return [draft, read];
}

/**
 * A field with a value of the body. It writes the value in its own way while nobody changes it, and
 * gives the new one with Enter or when the user leaves it. Escape brings the old one back.
 */
function Field({
  value,
  label,
  describedBy,
  wrong,
  numeric = true,
  onType,
  onCommit,
}: {
  value: string;
  label?: string;
  describedBy?: string | undefined;
  wrong: boolean;
  numeric?: boolean;
  onType: (text: string | null) => void;
  onCommit: (text: string) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const type = (next: string | null) => {
    setText(next);
    onType(next);
  };
  const commit = () => {
    if (text === null) return;
    if (text === value) type(null);
    else if (!wrong) {
      onCommit(text);
      setText(null);
    }
  };
  return (
    <input
      type="text"
      inputMode={numeric ? 'decimal' : 'text'}
      autoComplete="off"
      spellCheck={false}
      aria-label={label}
      aria-invalid={wrong}
      aria-describedby={describedBy}
      value={text ?? value}
      onFocus={({ target }) => numeric && target.select()}
      onChange={({ target }) => type(target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        if (event.key !== 'Escape' || text === null) return;
        event.stopPropagation();
        type(null);
      }}
    />
  );
}

function Problem({ id, text }: { id: string; text: string | undefined }) {
  return (
    <p className="field-problem" id={id} role="status">
      {text}
    </p>
  );
}

/** Changes the values of a body. */
export function BodyEditor({
  explorer,
  index,
  onApplied,
  onClose,
}: {
  explorer: Explorer;
  index: number;
  /** The body can have another place in the list after a change. */
  onApplied: () => void;
  onClose: () => void;
}) {
  const [draft, read] = useDraft(explorer, index);
  const [typed, setTyped] = useState<{ field: EditableField; draft: BodyDraft } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [massUnit, setMassUnit] = useState(() => chooseUnit(draft?.mass ?? 0, MASS_UNITS));
  const [radiusUnit, setRadiusUnit] = useState(() =>
    chooseUnit(draft?.radius ?? 0, RADIUS_UNITS, 0.4),
  );
  const [placeUnit] = useState(() =>
    draft?.reference && Math.hypot(...draft.position) < NEAR
      ? THOUSAND_KILOMETERS
      : ASTRONOMICAL_UNIT,
  );
  const ids = useId();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true });
  }, []);
  if (!draft) return null;

  const { workshop } = explorer;
  // What the user writes now has its explanations before it is applied.
  const shown = typed?.draft ?? draft;
  const problems = typed ? workshop.check(index, typed.draft) : {};
  const problemOf = (field: EditableField) =>
    typed?.field === field ? (problems[field] ?? Object.values(problems)[0]) : undefined;

  const type = (field: EditableField, values: Partial<BodyDraft> | null) =>
    setTyped(values && { field, draft: { ...draft, ...values } });
  const commit = (values: Partial<BodyDraft>) => {
    setFailure(null);
    workshop
      .apply(index, { ...draft, ...values })
      .then(() => {
        read();
        onApplied();
      })
      .catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)))
      .finally(() => setTyped(null));
  };

  const single = (field: 'mass' | 'radius', unit: Unit) => ({
    value: writeNumber(draft[field] / unit.size),
    wrong: problemOf(field) !== undefined,
    describedBy: `${ids}${field}`,
    onType: (text: string | null) =>
      type(field, text === null ? null : { [field]: parseNumber(text) * unit.size }),
    onCommit: (text: string) => commit({ [field]: parseNumber(text) * unit.size }),
  });
  const units = (label: string, all: readonly Unit[], unit: Unit, set: (unit: Unit) => void) => (
    <select
      aria-label={label}
      value={unit.name}
      onChange={({ target }) => set(all.find(({ name }) => name === target.value) ?? unit)}
    >
      {all.map(({ name }) => (
        <option key={name}>{name}</option>
      ))}
    </select>
  );
  const vector = (field: 'position' | 'velocity', unit: Unit) => {
    const change = (axis: number, text: string) =>
      draft[field].map((v, k) =>
        k === axis ? parseNumber(text) * unit.size : v,
      ) as unknown as Triple;
    const length = Math.hypot(...draft[field]) / unit.size;
    return (
      <div className="vector">
        {AXES.map((axis, k) => (
          <label key={axis}>
            <span>{axis}</span>
            <Field
              label={`${field === 'position' ? 'Position' : 'Velocity'} ${axis}, in ${unit.name}`}
              value={writePart((draft[field][k] ?? 0) / unit.size, length)}
              wrong={problemOf(field) !== undefined}
              describedBy={`${ids}${field}`}
              onType={(text) => type(field, text === null ? null : { [field]: change(k, text) })}
              onCommit={(text) => commit({ [field]: change(k, text) })}
            />
          </label>
        ))}
      </div>
    );
  };

  const orbit = workshop.orbitOf(shown);
  const density =
    (shown.mass * KILOGRAMS_PER_SUN) / ((4 / 3) * Math.PI * (shown.radius * METERS_PER_AU) ** 3);
  const name = draft.reference?.name ?? 'the center of mass';
  const from = name === 'Sun' ? 'the Sun' : name;
  const massive = draft.kind === 'massive';
  return (
    <aside
      className="panel details editor"
      aria-label={`Edit ${draft.name}`}
      ref={panel}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      <p className="kind">Edit</p>
      <div className="field">
        <Field
          numeric={false}
          label="Name"
          value={draft.name}
          wrong={problemOf('name') !== undefined}
          describedBy={`${ids}name`}
          onType={(text) => type('name', text === null ? null : { name: text })}
          onCommit={(name) => commit({ name })}
        />
        <Problem id={`${ids}name`} text={problemOf('name')} />
      </div>
      <div className="field">
        <span className="caption">
          Mass <small>{compareMass(shown.mass)}</small>
        </span>
        <div className="with-unit">
          <Field label="Mass" {...single('mass', massUnit)} />
          {units('Unit of mass', MASS_UNITS, massUnit, setMassUnit)}
        </div>
        <Problem id={`${ids}mass`} text={problemOf('mass')} />
      </div>
      {!draft.hole && (
        <div className="field">
          <span className="caption">
            Radius <small>{compareRadius(shown.radius)}</small>
          </span>
          <div className="with-unit">
            <Field label="Radius" {...single('radius', radiusUnit)} />
            {units('Unit of radius', RADIUS_UNITS, radiusUnit, setRadiusUnit)}
          </div>
          <Problem id={`${ids}radius`} text={problemOf('radius')} />
        </div>
      )}
      <div className="field">
        <span className="caption">
          From {from} <small>{placeUnit.name}</small>
        </span>
        {vector('position', placeUnit)}
        <Problem id={`${ids}position`} text={problemOf('position')} />
      </div>
      <div className="field">
        <span className="caption">
          Velocity <small>km/s</small>
        </span>
        {vector('velocity', KILOMETERS_PER_SECOND)}
        <Problem id={`${ids}velocity`} text={problemOf('velocity')} />
      </div>
      <dl>
        {draft.hole ? (
          <div>
            <dt>Horizon</dt>
            <dd>
              {written(horizonRadius(shown.mass), formatDistance)}
              <small>its radius</small>
            </dd>
          </div>
        ) : (
          <div>
            <dt>Density</dt>
            <dd>{describeDensity(density)}</dd>
          </div>
        )}
        {orbit && draft.reference && (
          <>
            <div>
              <dt>Distance</dt>
              <dd>{written(Math.hypot(...shown.position), formatDistance)}</dd>
            </div>
            <div>
              <dt>Speed</dt>
              <dd>{written(Math.hypot(...shown.velocity), formatSpeed)}</dd>
            </div>
            <div>
              <dt>One orbit</dt>
              <dd>
                {orbit.period === Infinity ? 'It escapes' : written(orbit.period, formatDuration)}
              </dd>
            </div>
            <div>
              <dt>Eccentricity</dt>
              <dd>
                {written(orbit.eccentricity, (value) => value.toFixed(3))}
                <small>{describeOrbit(orbit.eccentricity)}</small>
              </dd>
            </div>
          </>
        )}
      </dl>
      <p className="muted consequence">
        <strong>{massive ? 'It attracts the others' : 'It attracts nothing'}</strong>
        {massive
          ? 'Every orbit feels its mass.'
          : `It is too light to change other orbits, so its own pull is left out. From ${formatMass(MASS_LIMIT, 2).kilograms}, it attracts too.`}
      </p>
      {failure && (
        <p className="field-problem" role="alert">
          {failure}.
        </p>
      )}
      <p className="actions">
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      </p>
    </aside>
  );
}

const written = (value: number, format: (value: number) => string) =>
  Number.isFinite(value) ? format(value) : '–';

/** In grams per cubic centimeter, where water has 1. */
function describeDensity(density: number): string {
  if (!Number.isFinite(density) || density <= 0) return '–';
  const value = density / 1000;
  return `${value.toLocaleString('en', { maximumSignificantDigits: value >= 1000 ? 2 : 3 })} g/cm³`;
}

function describeOrbit(eccentricity: number): string {
  if (!Number.isFinite(eccentricity)) return '';
  if (eccentricity < 0.01) return 'a circle';
  if (eccentricity < 0.3) return 'almost a circle';
  return eccentricity < 1 ? 'a long ellipse' : 'it does not come back';
}
