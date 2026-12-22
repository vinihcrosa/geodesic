import { Fragment, useEffect, useRef, useState } from 'react';
import {
  GRAVITY_SETTINGS,
  GRAVITY_VIEWS,
  type GravityControls,
  type GravitySetting,
  type GravityView,
} from '../universe/gravity-controls';
import { COMPARED, LESSONS, lessonAddress } from '../universe/lessons';
import { RAMP_GRADIENT } from '../universe/gravity-ramp';

const VIEWS: Record<GravityView, { title: string; explanation: string; meaning: string }> = {
  grid: {
    title: 'Grid',
    explanation: 'A grid in space that contracts toward the masses',
    meaning:
      'Every mass pulls the cells in. The more they are pulled in, the more energy it takes to leave that place. Physicists call this the gravitational potential.',
  },
  sheet: {
    title: 'Sheet',
    explanation: 'The same as a flat sheet that sinks under the masses',
    meaning:
      'The same idea as the grid, on one flat surface. A deeper well takes more energy to leave. In space there is no up or down, so nothing really rolls into it.',
  },
  lines: {
    title: 'Lines',
    explanation: 'Lines that show where gravity pulls',
    meaning:
      'Let something go, and it starts to fall along the line, as the lights do. Each line ends at the body that pulls. The color shows how strong the pull is. The number of lines has no meaning.',
  },
  map: {
    title: 'Map',
    explanation: 'A plane with the strength of gravity',
    meaning:
      'A slice through space. The color is the strength of gravity there. Moving along one of its curves takes no energy, as walking on level ground.',
  },
};

/** The names of the settings, and the views that use each one. */
const SETTINGS: Record<GravitySetting, { title: string; views?: readonly GravityView[] }> = {
  depth: { title: 'Depth of the wells', views: ['grid', 'sheet'] },
  density: { title: 'Number of lines', views: ['grid', 'sheet', 'lines'] },
  opacity: { title: 'Opacity' },
  range: { title: 'Color scale' },
  height: { title: 'Height of the map', views: ['map'] },
  tilt: { title: 'Tilt of the map', views: ['map'] },
};

/** Powers of ten in m/s² that have a unit of their own. */
const MARKS = [
  [-9, '1 nm/s²'],
  [-6, '1 µm/s²'],
  [-3, '1 mm/s²'],
  [0, '1 m/s²'],
  [3, '1 km/s²'],
  [6, '1,000 km/s²'],
] as const;

/** The strength of gravity on the ground of the Earth, as a power of ten in m/s². */
const GROUND = Math.log10(9.82);

/** What the colors mean. It is on the page while any view of gravity is. */
export function GravityLegend({ controls }: { controls: GravityControls }) {
  const [from, to] = controls.range;
  const ground = (GROUND - from) / (to - from);
  const marks = MARKS.map(([power, text]) => ({ text, place: (power - from) / (to - from) }));
  return (
    <div
      className="gravity-legend"
      role="img"
      aria-label="Colors of the strength of gravity, from weak in blue to strong in yellow"
    >
      <i style={{ background: RAMP_GRADIENT }} />
      {ground > 0 && ground < 1 && (
        <b style={{ left: `${100 * ground}%` }} title="On the ground of the Earth: 9.8 m/s²" />
      )}
      {marks
        .filter(({ place }) => place > -0.001 && place < 1.001)
        .map(({ text, place }) => (
          <span key={text} style={{ left: `${100 * place}%` }}>
            {text}
          </span>
        ))}
    </div>
  );
}

/** Chooses and adjusts the views of gravity, and explains their colors. */
export function GravityBar({
  controls,
  onChange,
}: {
  controls: GravityControls;
  /** After any change, so that the page draws the interface again. */
  onChange: () => void;
}) {
  const [open, setOpen] = useState<'settings' | 'help' | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <section
      className="gravity-bar panel"
      aria-label="Gravity"
      ref={box}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(null);
      }}
    >
      <div className="gravity-views" role="group" aria-label="Views of gravity">
        {GRAVITY_VIEWS.map((view) => (
          <button
            key={view}
            type="button"
            aria-pressed={controls.has(view)}
            title={VIEWS[view].explanation}
            onClick={() => {
              controls.show(view, !controls.has(view));
              onChange();
            }}
          >
            {VIEWS[view].title}
          </button>
        ))}
      </div>
      <GravityLegend controls={controls} />
      <button
        type="button"
        className="round"
        aria-label="What does this show?"
        title="What does this show?"
        aria-expanded={open === 'help'}
        onClick={() => setOpen(open === 'help' ? null : 'help')}
      >
        ?
      </button>
      <button
        type="button"
        className="round"
        aria-label="Adjust the views"
        title="Adjust the views"
        aria-expanded={open === 'settings'}
        onClick={() => setOpen(open === 'settings' ? null : 'settings')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7.1h7.2a2.9 2.9 0 0 1 5.6 0H20v1.8h-3.2a2.9 2.9 0 0 1-5.6 0H4zm10-.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6M4 15.1h1.2a2.9 2.9 0 0 1 5.6 0H20v1.8h-9.2a2.9 2.9 0 0 1-5.6 0H4zm4-.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6" />
        </svg>
      </button>
      {open === 'help' && <GravityHelp controls={controls} />}
      {open === 'settings' && (
        <div className="panel popover gravity-settings">
          {(Object.keys(SETTINGS) as GravitySetting[]).map((name) => {
            const { title, views } = SETTINGS[name];
            if (views && !views.some((view) => controls.has(view))) return null;
            const { from, to } = GRAVITY_SETTINGS[name];
            return (
              <label key={name}>
                {title}
                <input
                  type="range"
                  min={from}
                  max={to}
                  step={(to - from) / 60}
                  value={controls.get(name)}
                  onChange={({ target }) => {
                    controls.set(name, target.valueAsNumber);
                    onChange();
                  }}
                />
              </label>
            );
          })}
          <button
            type="button"
            disabled={!controls.adjusted}
            onClick={() => {
              controls.reset();
              onChange();
            }}
          >
            Reset
          </button>
        </div>
      )}
    </section>
  );
}

/** What the visible views mean, and what is not real in them. */
function GravityHelp({ controls }: { controls: GravityControls }) {
  return (
    <div className="panel popover gravity-help">
      <dl>
        <dt>Colors</dt>
        <dd>
          How strong gravity is: weak in blue, strong in yellow. The white mark is the ground of the
          Earth, with 9.8 m/s²: each second, something that falls becomes 9.8 m/s faster.
        </dd>
        {GRAVITY_VIEWS.filter((view) => controls.has(view)).map((view) => (
          <Fragment key={view}>
            <dt>{VIEWS[view].title}</dt>
            <dd>{VIEWS[view].meaning}</dd>
          </Fragment>
        ))}
        <dt>In real space</dt>
        <dd>
          There is nothing to see there: these are drawings, and not pictures of space. Einstein
          found that mass does bend space, but next to the Sun only by some parts in a million. The
          wells here are much deeper, so that you can see and compare them.
        </dd>
      </dl>
      <p>
        See it in a small scene:{' '}
        {LESSONS.map((lesson, i) => (
          <Fragment key={lesson.id}>
            {i > 0 && ', '}
            <a href={lessonAddress(lesson)}>{lesson.name}</a>
          </Fragment>
        ))}
        .
      </p>
      <p>
        Compare the grid around{' '}
        {COMPARED.map(({ name, address }, i) => (
          <Fragment key={name}>
            {['', ', ', ' and '][i]}
            <a href={address}>{name}</a>
          </Fragment>
        ))}
        , each from 16 times its radius.
      </p>
    </div>
  );
}
