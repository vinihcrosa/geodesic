import { seriesOf } from '../universe/hole-scenes';
import { lessonAddress, type Lesson, type Truth } from '../universe/lessons';
import { useEffect, useState, type ReactNode } from 'react';
import type { Estimate, Surface } from '../sim/belt';
import type { KnownBody } from '../sim/systems';
import {
  BELT,
  surfaceGravity,
  type AsteroidDetails,
  type BodyMotion,
  type Explorer,
} from '../universe/explorer';
import { levelOf, type Disk, type DiskColors, type DiskLevel } from '../universe/accretion';
import { holeOrbitSpeed } from '../universe/body-types';
import type { ScaleMode } from '../universe/scale';
import { BODY_NOTES } from './body-notes';
import {
  formatDistance,
  formatDuration,
  formatLightTime,
  formatMass,
  formatSpeed,
  formatSuns,
} from './format';
import { EARTH } from './units';

/** Time between updates of the numbers, in milliseconds. */
const REFRESH = 250;
const KILOMETERS_PER_AU = 149_597_870.7;

const KINDS: Record<KnownBody['kind'], string> = {
  star: 'Star',
  'black-hole': 'Black hole',
  planet: 'Planet',
  'dwarf-planet': 'Dwarf planet',
  moon: 'Moon',
  asteroid: 'Asteroid',
};

const SURFACES: Record<Surface, string> = {
  carbon: 'Dark, with carbon',
  stony: 'Rock',
  metal: 'With metal',
};
/** Distance between the Earth and the Moon, in AU. */
const MOON_DISTANCE = 384_400 / KILOMETERS_PER_AU;

const round = (value: number, digits: number) =>
  value.toLocaleString('en', { maximumSignificantDigits: digits });

function describeKind(
  body: KnownBody,
  bodies: readonly KnownBody[],
  lesson: Lesson | null,
): string {
  if (body.formed) return `${KINDS[body.kind]}, formed by an impact`;
  if (lesson?.bodies.some(({ id }) => id === body.id)) return KINDS[body.kind];
  if (body.added) return `${KINDS[body.kind]}, added by you`;
  if (body.kind === 'moon') {
    const planet = bodies.find(({ id }) => id === body.parent);
    return planet ? `Moon of ${planet.name}` : 'Moon without a planet';
  }
  if (body.kind === 'asteroid') {
    const center = bodies.find(({ id }) => id === body.parent);
    if (center?.kind === 'black-hole') return `Asteroid ${body.number ?? ''}, invented`;
    if (!body.id.startsWith('asteroid-')) return `Asteroid ${body.number ?? ''}, near the Earth`;
    if (body.id === 'asteroid-1') return 'Dwarf planet and asteroid 1, in the main belt';
    return `Asteroid ${body.number ?? ''}, in the main belt`;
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
  onTour,
  onEdit,
  onRemove,
}: {
  explorer: Explorer;
  focus: number;
  mode: ScaleMode;
  onTour: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { bodies } = explorer;
  const body = bodies[focus];
  const asteroid = explorer.asteroid(focus);
  return (
    <aside className="panel details" aria-label="Details">
      {body && asteroid ? (
        <AsteroidPanel
          key={body.id}
          explorer={explorer}
          index={focus}
          body={body}
          asteroid={asteroid}
          mode={mode}
        />
      ) : focus === BELT ? (
        <BeltPanel explorer={explorer} mode={mode} onTour={onTour} />
      ) : body ? (
        <BodyDetails key={body.id} explorer={explorer} index={focus} body={body} mode={mode} />
      ) : explorer.lesson && !explorer.workshop.history.undo ? (
        <LessonPanel explorer={explorer} lesson={explorer.lesson} />
      ) : (
        <>
          <h1>The solar system</h1>
          {explorer.altered ? (
            <p>
              No longer the one of 1 January 2026.{' '}
              {bodies.filter(({ id }) => id !== '').length.toLocaleString('en')} worlds
              {explorer.asteroidCount > 0 && ' and the asteroid belt'} now move with your changes.
            </p>
          ) : (
            <p>
              The Sun, eight planets, Pluto and{' '}
              {bodies.filter(({ kind }) => kind === 'moon').length} moons attract each other, from
              their real positions on 1 January 2026.
              {explorer.asteroidCount > 0 &&
                ` ${explorer.asteroidCount.toLocaleString('en')} asteroids move between Mars and Jupiter.`}
            </p>
          )}
          <p className="muted">
            Choose a world in the list or click on it. Drag to look around and scroll to approach.
          </p>
        </>
      )}
      {body && explorer.canHaveClock(focus) && (
        <ClockSwitch key={`clock ${body.id}`} explorer={explorer} index={focus} />
      )}
      {body && explorer.workshop.canEdit(focus) && (
        <p className="actions pair">
          <button type="button" className="primary" title="Edit (E)" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="primary" title="Remove (Delete)" onClick={onRemove}>
            Remove
          </button>
        </p>
      )}
    </aside>
  );
}

/** Shows the clock of the body next to the one of the simulation. */
function ClockSwitch({ explorer, index }: { explorer: Explorer; index: number }) {
  const [shown, setShown] = useState(() => explorer.hasClock(index));
  useEffect(() => {
    const timer = setInterval(() => setShown(explorer.hasClock(index)), REFRESH);
    return () => clearInterval(timer);
  }, [explorer, index]);
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={shown}
        onChange={({ target }) => {
          if (target.checked !== explorer.hasClock(index)) explorer.toggleClock(index);
          setShown(target.checked);
        }}
      />
      Show its clock
    </label>
  );
}

/** What to look at in a small world, and the way to the other ones. */
function LessonPanel({ explorer, lesson }: { explorer: Explorer; lesson: Lesson }) {
  const { name, scenes } = seriesOf(lesson);
  const index = scenes.indexOf(lesson);
  const next = scenes[index + 1];
  const { cameras, truth } = lesson;
  /** The main scene of the black hole: the others are experiments with it. */
  const hub = cameras ? scenes[0] : undefined;
  return (
    <>
      <p className="kind">
        {!hub
          ? `${name}, scene ${index + 1} of ${scenes.length}`
          : hub === lesson
            ? 'Black hole'
            : name}
      </p>
      <h1>{lesson.name}</h1>
      {lesson.explanation.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {hub && hub !== lesson && (
        <p className="actions pair">
          <a className="primary" href={lessonAddress(lesson)}>
            Start again
          </a>
          <a className="primary" href={lessonAddress(hub)}>
            Back
          </a>
        </p>
      )}
      {hub && (
        <nav className="choices" aria-label="Experiments">
          <h2>{hub === lesson ? 'Experiments' : 'Other experiments'}</h2>
          <ul>
            {scenes
              .filter((scene) => scene !== hub && scene !== lesson)
              .map((scene) => (
                <li key={scene.id}>
                  <a href={lessonAddress(scene)}>
                    {scene.name}
                    <small>{scene.summary}</small>
                  </a>
                </li>
              ))}
          </ul>
        </nav>
      )}
      {cameras && (
        <section className="cameras" aria-label="Cameras">
          <h2>Cameras</h2>
          {cameras.map((camera) => (
            <button key={camera.name} type="button" onClick={() => explorer.show(camera)}>
              {camera.name}
            </button>
          ))}
        </section>
      )}
      {truth && <TruthNotes truth={truth} />}
      {!hub && (
        <p className="actions pair">
          {next && (
            <a className="primary" href={lessonAddress(next)}>
              Next scene
            </a>
          )}
          <a className="primary" href="?scene=system&focus=sun">
            Solar system
          </a>
        </p>
      )}
    </>
  );
}

const TRUTHS = [
  ['measured', 'Measured'],
  ['calculated', 'Calculated'],
  ['artistic', 'Artistic'],
] as const;

/** What of the image is real. */
function TruthNotes({ truth }: { truth: Truth }) {
  return (
    <details className="truth">
      <summary>What is real here</summary>
      {TRUTHS.map(([kind, title]) => (
        <section key={kind}>
          <h3>{title}</h3>
          <ul>
            {truth[kind].map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </section>
      ))}
    </details>
  );
}

/** The motion of a body, updated some times per second. */
function useMotion(explorer: Explorer, index: number): BodyMotion | null {
  const [motion, setMotion] = useState<BodyMotion | null>(() => explorer.motion(index));
  useEffect(() => {
    const timer = setInterval(() => setMotion(explorer.motion(index)), REFRESH);
    return () => clearInterval(timer);
  }, [explorer, index]);
  return motion;
}

/** In real mode, the asteroids are too small to be seen from far away. */
function MarkSwitch({ explorer }: { explorer: Explorer }) {
  const [marked, setMarked] = useState(explorer.marked);
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={marked}
        onChange={({ target }) => {
          explorer.mark(target.checked);
          setMarked(target.checked);
        }}
      />
      Mark each asteroid with a point
    </label>
  );
}

/** Circles at the distances of the list, over the image. */
function HoleMarkSwitch({ explorer }: { explorer: Explorer }) {
  const [marked, setMarked] = useState(explorer.holesMarked);
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={marked}
        onChange={({ target }) => {
          explorer.markHoles(target.checked);
          setMarked(target.checked);
        }}
      />
      Show these distances as circles
    </label>
  );
}

/** The whole asteroid belt: what is drawn, and why it looks empty with real sizes. */
function BeltPanel({
  explorer,
  mode,
  onTour,
}: {
  explorer: Explorer;
  mode: ScaleMode;
  onTour: () => void;
}) {
  const spacing = explorer.asteroidSpacing;
  const million = Math.round((spacing * KILOMETERS_PER_AU) / 1e6);
  const count = explorer.asteroidCount.toLocaleString('en');
  if (explorer.beltInvented) {
    return (
      <>
        <p className="kind">Around the black hole</p>
        <h1>Belt of asteroids</h1>
        <p>
          {count} invented asteroids, each with the speed that keeps it at its distance from the
          hole. On average, the closest neighbor of each one is {million} million km away.
        </p>
        <p className="actions">
          <button type="button" className="primary" onClick={onTour}>
            Fly through the belt
          </button>
        </p>
      </>
    );
  }
  return (
    <>
      <p className="kind">Between Mars and Jupiter</p>
      <h1>Asteroid belt</h1>
      <p>
        The {count} brightest asteroids of the main belt, in their real orbits. Together, all the
        asteroids have 3% of the mass of the Moon.
      </p>
      {mode === 'real' ? (
        <>
          <p>
            <strong>Why does it look empty?</strong> Because it is. On average, the closest neighbor
            of each of these asteroids is {million} million km away,{' '}
            {round(spacing / MOON_DISTANCE, 2)} times the distance to the Moon, and most of them are
            less than 20 km wide. Spacecraft cross the belt without having to avoid anything.
          </p>
          <MarkSwitch explorer={explorer} />
        </>
      ) : (
        <p className="muted">
          Asteroids are drawn thousands of times larger, to be visible. The real ones are {million}{' '}
          million km from each other. Choose the real scale to see the difference: the orbits are
          the same.
        </p>
      )}
      <p className="actions">
        <button type="button" className="primary" onClick={onTour}>
          Fly through the belt
        </button>
      </p>
      <Origin />
    </>
  );
}

function Origin() {
  return (
    <p className="muted">
      Data:{' '}
      <a href="https://ssd.jpl.nasa.gov/tools/sbdb_query.html" target="_blank" rel="noreferrer">
        JPL Small-Body Database
      </a>
      . Shapes and ground are invented.
    </p>
  );
}

/** Data of an asteroid of the belt. What nobody has measured is marked as an estimate. */
function AsteroidPanel({
  explorer,
  index,
  body,
  asteroid,
  mode,
}: {
  explorer: Explorer;
  index: number;
  body: KnownBody;
  asteroid: AsteroidDetails;
  mode: ScaleMode;
}) {
  const motion = useMotion(explorer, index);
  const enlargement = explorer.enlargement(index);
  const { diameter, mass, albedo, surface, period, axis, eccentricity, inclination } = asteroid;
  const origin = ({ measured }: Estimate<unknown>, precision = '') =>
    measured ? `measured${precision}` : 'estimated';
  const error = diameter.error === null ? '' : `, ± ${round(diameter.error, 2)} km`;
  return (
    <>
      <p className="kind">{describeKind(body, explorer.bodies, explorer.lesson)}</p>
      <h1>{body.name}</h1>
      {BODY_NOTES[body.id] && <p>{BODY_NOTES[body.id]}</p>}
      <dl>
        <Row
          label="Diameter"
          value={`${round(diameter.value, 3)} km`}
          extra={origin(diameter, error)}
        />
        <Row label="Mass" value={formatMass(mass.value, 2).kilograms} extra={origin(mass)} />
        <Row label="Surface" value={SURFACES[surface.value]} extra={origin(surface)} />
        <Row
          label="Reflects"
          value={`${round(100 * albedo.value, 2)}% of the light`}
          extra={origin(albedo)}
        />
        <Row
          label="One turn"
          value={period === null ? 'Unknown' : formatDuration(period / 24)}
          extra={period === null ? 'the one on screen is invented' : 'measured'}
        />
      </dl>
      <dl>
        {!explorer.beltInvented && (
          <>
            <Row
              label="One orbit"
              value={formatDuration(365.256_898 * axis ** 1.5)}
              extra="on 1 January 2026"
            />
            <Row
              label="From the Sun"
              value={motion ? formatDistance(motion.fromSun) : ''}
              extra={`from ${round(axis * (1 - eccentricity), 3)} to ${round(axis * (1 + eccentricity), 3)} AU`}
            />
            <Row
              label="Orbit tilted"
              value={`${round((inclination * 180) / Math.PI, 3)}°`}
              extra="from the orbit of the Earth"
            />
          </>
        )}
        {motion && <Row label="Orbital speed" value={formatSpeed(motion.speed)} />}
      </dl>
      {mode === 'cinematic' ? (
        <p className="muted">
          Drawn {Number(round(enlargement, 2).replaceAll(',', '')).toLocaleString('en')} times
          larger, to be visible.
        </p>
      ) : (
        <MarkSwitch explorer={explorer} />
      )}
      {!explorer.beltInvented && <Origin />}
    </>
  );
}

/** What describes a black hole: only its mass, because this one does not rotate. */
function HoleData({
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
  const read = () => ({ captured: explorer.captured(index), disk: explorer.disk(index) });
  const [{ captured, disk }, setGas] = useState(read);
  useEffect(() => {
    const timer = setInterval(
      () => setGas({ captured: explorer.captured(index), disk: explorer.disk(index) }),
      REFRESH,
    );
    return () => clearInterval(timer);
  }, [explorer, index]);
  const { mass, radius } = body;
  const last = 3 * radius;
  const period = (2 * Math.PI * last) / holeOrbitSpeed(last, mass);
  // What fell directly, and what went through the disk.
  const swallowed = captured ? captured.gas + Math.max(captured.settled - (disk?.mass ?? 0), 0) : 0;
  return (
    <>
      <dl>
        <Row label="Mass" value={`${round(mass, 3)} ${round(mass, 3) === '1' ? 'Sun' : 'Suns'}`} />
        <Row
          label="Horizon"
          value={`${round(radius * KILOMETERS_PER_AU, 3)} km`}
          extra="no way back"
        />
        <Row label="Photon sphere" value={formatDistance(1.5 * radius)} extra="light goes around" />
        <Row
          label="Capture radius"
          value={formatDistance(2 * radius)}
          extra="for what falls from far"
        />
        <Row
          label="Last stable orbit"
          value={formatDistance(last)}
          extra={`one turn in ${formatDuration(period)}`}
        />
        {swallowed > 0 && (
          <Row
            label="Swallowed"
            value={formatMass(swallowed).kilograms}
            extra={`of gas, ${round(swallowed, 2)} Suns`}
          />
        )}
        {captured && captured.count > 0 && (
          <Row
            label="Captured"
            value={`${captured.count.toLocaleString('en')} ${captured.count === 1 ? 'body' : 'bodies'}`}
            extra={captured.last && `last: ${captured.last}`}
          />
        )}
      </dl>
      <DiskChoice explorer={explorer} index={index} disk={disk} />
      {disk && <DiskData explorer={explorer} disk={disk} />}
      <SizeChoice explorer={explorer} index={index} body={body} mode={mode} />
      <LightChoice explorer={explorer} index={index} />
      <HoleMarkSwitch explorer={explorer} />
    </>
  );
}

/** A row of buttons of which one is active. */
function Choice<T extends string | number>({
  label,
  options,
  value,
  onChoose,
  children,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T | null;
  onChoose: (value: T) => void;
  children?: ReactNode;
}) {
  return (
    <section className="choice">
      <h2>{label}</h2>
      <div role="radiogroup" aria-label={label}>
        {options.map(([option, title]) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === value}
            onClick={() => onChoose(option)}
          >
            {title}
          </button>
        ))}
      </div>
      {children && <p aria-live="polite">{children}</p>}
    </section>
  );
}

const DISK_OPTIONS = [
  ['none', 'None'],
  ['faint', 'Faint'],
  ['bright', 'Bright'],
  ['brightest', 'Brightest'],
] as const satisfies readonly (readonly [DiskLevel, string])[];

/** Gives a disk to the hole, or takes it away. */
function DiskChoice({
  explorer,
  index,
  disk,
}: {
  explorer: Explorer;
  index: number;
  disk: Disk | null;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  const level = levelOf(disk);
  return (
    <Choice
      label="Disk of gas"
      options={DISK_OPTIONS}
      value={level}
      onChoose={(next) => {
        setFailure(null);
        explorer.workshop
          .giveDisk(index, next)
          .catch((error: unknown) => setFailure(String(error)));
      }}
    >
      {failure ??
        (level === null
          ? disk?.fed
            ? 'Gas from outside keeps it bright.'
            : 'This gas comes from something that the hole tore apart, and it will fade.'
          : level === 'none'
            ? 'Without gas, a black hole gives no light.'
            : 'It never fades, because new gas arrives from outside. That gas has no effect on the other bodies.')}
    </Choice>
  );
}

const SIZE_OPTIONS = [
  [1, 'Normal'],
  [2, 'Large'],
  [4, 'Very large'],
] as const;

/** Changes how large the hole is on screen. In real mode it has its real size. */
function SizeChoice({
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
  if (mode === 'real') {
    return (
      <p className="muted">
        Drawn with its real size. In cinematic mode it can be larger, so that it is visible.
      </p>
    );
  }
  return (
    <Choice
      label="Size on screen"
      options={SIZE_OPTIONS}
      value={body.enlarged ?? 1}
      onChoose={(size) => void explorer.workshop.enlarge(index, size)}
    >
      Only the image changes, and what is close to the hole moves away with it. Its gravity and its
      real radius stay the same.
    </Choice>
  );
}

/** Chooses which hole bends light, and says what several of them cannot do. */
function LightChoice({ explorer, index }: { explorer: Explorer; index: number }) {
  const [count, setCount] = useState(explorer.holeCount);
  const [chosen, setChosen] = useState(explorer.bending);
  useEffect(() => {
    const timer = setInterval(() => {
      setCount(explorer.holeCount);
      setChosen(explorer.bending);
    }, REFRESH);
    return () => clearInterval(timer);
  }, [explorer]);
  if (count < 2) return null;
  const other = chosen >= 0 && chosen !== index ? explorer.bodies[chosen]?.name : undefined;
  return (
    <Choice
      label="Which hole bends light"
      options={[
        ['auto', 'Automatic'],
        ['own', 'This one'],
        ...(other ? ([['other', other]] as const) : []),
      ]}
      value={other ? 'other' : chosen === index ? 'own' : 'auto'}
      onChoose={(next) => {
        if (next === 'other') return;
        explorer.bend(next === 'own' ? index : -1);
        setChosen(explorer.bending);
      }}
    >
      There are {count} black holes. The image follows light around only one of them: automatically,
      the one that looks largest. The others are dark circles with a flat disk. Their orbits are
      exact only while one is much heavier than the rest. They give no gravitational waves, and when
      two of them meet, they simply become one.
    </Choice>
  );
}

/** Puts a black hole with the same mass in the place of a star. */
function CollapseButton({ explorer, index }: { explorer: Explorer; index: number }) {
  return (
    <section className="choice">
      <h2>What if it were a black hole?</h2>
      <button
        type="button"
        className="primary"
        onClick={() => void explorer.workshop.collapse(index)}
      >
        Replace with a black hole
      </button>
      <p>It has the same mass, so the orbits around it stay the same. Only the light goes out.</p>
    </section>
  );
}

/** The gas that turns around a black hole and feeds it. */
function DiskData({ explorer, disk }: { explorer: Explorer; disk: Disk }) {
  const { mass, radius, rate, luminosity, strength } = disk;
  const limit =
    strength > 1.995
      ? `${round(strength, 2)} times`
      : `${round(100 * strength, strength < 0.0995 ? 2 : 3)}% of`;
  return (
    <>
      <dl>
        <Row label="Gas in it" value={formatMass(mass, 3).kilograms} extra={formatSuns(mass)} />
        <Row label="Disk radius" value={formatDistance(radius)} extra="where most of the gas is" />
        <Row label="Feeds the hole" value={formatMass(rate / 24, 3).kilograms} extra="each hour" />
        <Row
          label="Brightness"
          value={formatSuns(luminosity)}
          extra={`${limit} the limit where light pushes the gas away`}
        />
        <Row
          label="Hottest gas"
          value={`${round(disk.temperature, 2)} K`}
          extra="before gravity and motion change its color"
        />
      </dl>
      <DiskColorSwitch explorer={explorer} />
    </>
  );
}

const DISK_COLORS: Record<DiskColors, { title: string; explanation: string }> = {
  cinematic: {
    title: 'Cinematic colors',
    explanation:
      'Artistic: the gas is colder than in reality, so that its differences are visible, and its threads are invented. Real: the shape, the turn, and that the side that comes towards you is brighter and bluer.',
  },
  physical: {
    title: 'Physical colors',
    explanation:
      'The color of the real temperature. Most of this light is ultraviolet or X-rays, so what the eye sees is blue and almost the same everywhere. The threads are still invented.',
  },
};

/** Changes how the colors of the gas are chosen, and says what is not real. */
function DiskColorSwitch({ explorer }: { explorer: Explorer }) {
  const [colors, setColors] = useState(explorer.diskColors);
  return (
    <section className="disk-colors">
      <div role="radiogroup" aria-label="Colors of the disk">
        {(Object.keys(DISK_COLORS) as DiskColors[]).map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={name === colors}
            onClick={() => {
              explorer.colorDisks(name);
              setColors(name);
            }}
          >
            {DISK_COLORS[name].title}
          </button>
        ))}
      </div>
      <p aria-live="polite">{DISK_COLORS[colors].explanation}</p>
    </section>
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
  const motion = useMotion(explorer, index);
  const center = explorer.bodies[explorer.heart];
  const radius = body.radius * KILOMETERS_PER_AU;
  const mass = formatMass(body.mass);
  const day = (2 * Math.PI) / Math.abs(body.rotation.speed);
  const parent = explorer.bodies.find(({ id }) => id === body.parent);
  const enlargement = explorer.enlargement(index);
  const isEarth = body.id === 'earth';
  return (
    <>
      <p className="kind">{describeKind(body, explorer.bodies, explorer.lesson)}</p>
      <h1>{body.name}</h1>
      {BODY_NOTES[body.id] && <p>{BODY_NOTES[body.id]}</p>}
      {body.kind === 'black-hole' && (
        <HoleData key={body.id} explorer={explorer} index={index} body={body} mode={mode} />
      )}
      {body.kind !== 'black-hole' && (
        <dl>
          <Row
            label="Radius"
            value={`${round(radius, radius < 1000 ? 3 : 5)} km`}
            extra={!isEarth && `${round(body.radius / EARTH.radius, 3)} × Earth`}
          />
          <Row label="Mass" value={mass.kilograms} extra={!isEarth && mass.earths} />
          <Row label="Surface gravity" value={`${round(surfaceGravity(body, EARTH), 3)} g`} />
          <Row
            label="One turn"
            value={Number.isFinite(day) ? formatDuration(day) : 'It does not turn'}
            extra={body.rotation.speed < 0 && 'backwards'}
          />
          {motion && (
            <Row
              label="One orbit"
              value={motion.period === Infinity ? 'It escapes' : formatDuration(motion.period)}
            />
          )}
        </dl>
      )}
      {motion && (
        <dl>
          {body.kind === 'moon' && parent && (
            <Row label={`From ${parent.name}`} value={formatDistance(motion.distance)} />
          )}
          <Row
            label={`From ${center?.id === 'sun' ? 'the Sun' : (center?.name ?? '')}`}
            value={formatDistance(motion.fromSun)}
            extra={formatLightTime(motion.fromSun)}
          />
          <Row
            label="Orbital speed"
            value={formatSpeed(motion.speed)}
            extra={body.kind === 'moon' && parent && `around ${parent.name}`}
          />
        </dl>
      )}
      {body.kind === 'star' && explorer.workshop.canEdit(index) && (
        <CollapseButton explorer={explorer} index={index} />
      )}
      {body.kind !== 'star' && body.kind !== 'black-hole' && explorer.unlit && (
        <p className="muted">
          No star gives light here, so its surface is dark. A black hole gives light only with a
          disk of gas.
        </p>
      )}
      {mode === 'cinematic' && enlargement > 1.5 && (
        <p className="muted">
          Drawn {round(enlargement, 2)} times larger, to be visible. The data is the real one.
        </p>
      )}
    </>
  );
}
