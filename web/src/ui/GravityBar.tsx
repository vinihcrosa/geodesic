import { useEffect, useRef, useState } from 'react';
import {
  GRAVITY_SETTINGS,
  GRAVITY_VIEWS,
  type GravityControls,
  type GravitySetting,
  type GravityView,
} from '../universe/gravity-controls';
import { RAMP_GRADIENT } from '../universe/gravity-ramp';

const VIEWS: Record<GravityView, { title: string; explanation: string }> = {
  grid: { title: 'Grid', explanation: 'A grid in space that contracts toward the masses' },
  sheet: { title: 'Sheet', explanation: 'The same as a flat sheet that sinks under the masses' },
  lines: { title: 'Lines', explanation: 'Lines that show where gravity pulls' },
  map: { title: 'Map', explanation: 'A plane with the strength of gravity' },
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

/** What the colors mean. It is on the page while any view of gravity is. */
export function GravityLegend({ controls }: { controls: GravityControls }) {
  const [from, to] = controls.range;
  const marks = MARKS.map(([power, text]) => ({ text, place: (power - from) / (to - from) }));
  return (
    <div className="gravity-legend">
      <i style={{ background: RAMP_GRADIENT }} />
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
  const [adjusting, setAdjusting] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!adjusting) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setAdjusting(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [adjusting]);
  return (
    <section
      className="gravity-bar panel"
      aria-label="Gravity"
      ref={box}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !adjusting) return;
        event.stopPropagation();
        setAdjusting(false);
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
        aria-label="Adjust the views"
        title="Adjust the views"
        aria-expanded={adjusting}
        onClick={() => setAdjusting(!adjusting)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7.1h7.2a2.9 2.9 0 0 1 5.6 0H20v1.8h-3.2a2.9 2.9 0 0 1-5.6 0H4zm10-.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6M4 15.1h1.2a2.9 2.9 0 0 1 5.6 0H20v1.8h-9.2a2.9 2.9 0 0 1-5.6 0H4zm4-.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6" />
        </svg>
      </button>
      {adjusting && (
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
