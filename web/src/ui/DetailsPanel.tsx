import { useEffect, useState, type ReactNode } from 'react';
import type { KnownBody } from '../sim/systems';
import { surfaceGravity, type BodyMotion, type Explorer } from '../universe/explorer';
import type { ScaleMode } from '../universe/scale';
import { BODY_NOTES } from './body-notes';
import { formatDistance, formatDuration, formatLightTime, formatMass, formatSpeed } from './format';

/** Time between updates of the numbers, in milliseconds. */
const REFRESH = 250;
const KILOMETERS_PER_AU = 149_597_870.7;

const KINDS: Record<KnownBody['kind'], string> = {
  star: 'Star',
  planet: 'Planet',
  'dwarf-planet': 'Dwarf planet',
  moon: 'Moon',
  asteroid: 'Asteroid',
};

const round = (value: number, digits: number) =>
  value.toLocaleString('en', { maximumSignificantDigits: digits });

function describeKind(body: KnownBody, bodies: readonly KnownBody[]): string {
  if (body.kind === 'moon') {
    return `Moon of ${bodies.find(({ id }) => id === body.parent)?.name ?? ''}`;
  }
  if (body.kind === 'asteroid') {
    const inBelt = body.id.startsWith('asteroid-');
    return `Asteroid ${body.number ?? ''}, ${inBelt ? 'in the main belt' : 'near the Earth'}`;
  }
  return KINDS[body.kind];
}

function Row({ label, value, extra }: { label: string; value: ReactNode; extra?: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {value}
        {extra && <small>{extra}</small>}
      </dd>
    </div>
  );
}

/** Real data of the body in the center. */
export function DetailsPanel({
  explorer,
  focus,
  mode,
}: {
  explorer: Explorer;
  focus: number;
  mode: ScaleMode;
}) {
  const { bodies } = explorer;
  const body = bodies[focus];
  return (
    <aside className="panel details" aria-label="Details">
      {body ? (
        <BodyDetails key={body.id} explorer={explorer} index={focus} body={body} mode={mode} />
      ) : (
        <>
          <h1>The solar system</h1>
          <p>
            The Sun, eight planets, Pluto and {bodies.filter(({ kind }) => kind === 'moon').length}{' '}
            moons attract each other, from their real positions on 1 January 2026.
          </p>
          <p className="muted">
            Choose a world in the list or click on it. Drag to look around and scroll to approach.
          </p>
        </>
      )}
    </aside>
  );
}

function BodyDetails({
  explorer,
  index,
  body,
  mode,
}: {
  explorer: Explorer;
  index: number;
  body: KnownBody;
  mode: ScaleMode;
}) {
  const [motion, setMotion] = useState<BodyMotion | null>(() => explorer.motion(index));
  useEffect(() => {
    const timer = setInterval(() => setMotion(explorer.motion(index)), REFRESH);
    return () => clearInterval(timer);
  }, [explorer, index]);

  const earth = explorer.bodies.find(({ id }) => id === 'earth') ?? body;
  const radius = body.radius * KILOMETERS_PER_AU;
  const mass = formatMass(body.mass);
  const day = (2 * Math.PI) / Math.abs(body.rotation.speed);
  const parent = explorer.bodies.find(({ id }) => id === body.parent);
  const enlargement = explorer.enlargement(index);
  const isEarth = body.id === 'earth';
  return (
    <>
      <p className="kind">{describeKind(body, explorer.bodies)}</p>
      <h1>{body.name}</h1>
      <p>{BODY_NOTES[body.id]}</p>
      <dl>
        <Row
          label="Radius"
          value={`${round(radius, radius < 1000 ? 3 : 5)} km`}
          extra={!isEarth && `${round(body.radius / earth.radius, 3)} × Earth`}
        />
        <Row label="Mass" value={mass.kilograms} extra={!isEarth && mass.earths} />
        <Row label="Surface gravity" value={`${round(surfaceGravity(body, earth), 3)} g`} />
        <Row
          label="One turn"
          value={formatDuration(day)}
          extra={body.rotation.speed < 0 && 'backwards'}
        />
        {motion && <Row label="One orbit" value={formatDuration(motion.period)} />}
      </dl>
      {motion && (
        <dl>
          {body.kind === 'moon' && (
            <Row label={`From ${parent?.name ?? ''}`} value={formatDistance(motion.distance)} />
          )}
          <Row
            label="From the Sun"
            value={formatDistance(motion.fromSun)}
            extra={formatLightTime(motion.fromSun)}
          />
          <Row
            label="Orbital speed"
            value={formatSpeed(motion.speed)}
            extra={body.kind === 'moon' && `around ${parent?.name ?? ''}`}
          />
        </dl>
      )}
      {mode === 'cinematic' && enlargement > 1.5 && (
        <p className="muted">
          Drawn {round(enlargement, 2)} times larger, to be visible. The data is the real one.
        </p>
      )}
    </>
  );
}
