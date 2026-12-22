import { useEffect, useState } from 'react';
import type { ClockState, SimulationClock } from '../sim/clock';
import { formatDate, formatDuration } from './format';

/** Time between updates of the numbers, in milliseconds. */
const REFRESH = 100;
/** Below this fraction of the requested speed, the bar says that the computer cannot keep up. */
const ENOUGH = 0.97;
const ENOUGH_QUIET = 0.9;

const SHORTCUTS: Record<string, (clock: SimulationClock) => void> = {
  ' ': (clock) => clock.toggle(),
  ArrowRight: (clock) => clock.step(),
  ArrowUp: (clock) => clock.changeSpeed(1),
  ArrowDown: (clock) => clock.changeSpeed(-1),
};

function handleKey(clock: SimulationClock, event: KeyboardEvent): boolean {
  const { target, key } = event;
  const action = SHORTCUTS[key];
  if (!action || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (target instanceof HTMLElement) {
    if (target.closest('input, select, textarea, [contenteditable]')) return false;
    // The space bar already activates the button that has the focus.
    if (key === ' ' && target.closest('a, button')) return false;
  }
  event.preventDefault();
  if (key === ' ' && event.repeat) return false;
  action(clock);
  return true;
}

function describeAchieved({ paused, achieved }: ClockState, slow: boolean, quiet: boolean): string {
  if (paused) return 'Paused';
  if (quiet && !slow) return 'Speed of time';
  if (achieved === null) return 'Measuring…';
  if (achieved <= 0) return 'Stopped';
  return `${slow ? 'Only' : 'Achieved'} ${formatDuration(achieved)} / s`;
}

/** Date and speed of the simulation, with their controls. `quiet` shows only problems of speed. */
export function TimeBar({ clock, quiet = false }: { clock: SimulationClock; quiet?: boolean }) {
  const [state, setState] = useState(clock.state);

  useEffect(() => {
    const refresh = () => setState(clock.state);
    const timer = setInterval(refresh, REFRESH);
    const onKey = (event: KeyboardEvent) => {
      if (handleKey(clock, event)) refresh();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [clock]);

  const run = (action: () => void) => () => {
    action();
    setState(clock.state);
  };
  const { paused, speed, achieved } = state;
  const { date, time } = formatDate(state.date);
  const slow = achieved !== null && achieved < speed * (quiet ? ENOUGH_QUIET : ENOUGH);

  return (
    <section className="time-bar panel" aria-label="Time">
      <button
        type="button"
        className="round primary"
        aria-label={paused ? 'Resume' : 'Pause'}
        title={paused ? 'Resume (space)' : 'Pause (space)'}
        onClick={run(() => clock.toggle())}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={paused ? 'M8 5v14l11-7z' : 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z'} />
        </svg>
      </button>
      <button
        type="button"
        className="round"
        aria-label="Single step"
        title={`Advance ${formatDuration(speed)} and pause (→)`}
        onClick={run(() => clock.step())}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 5v14l9-7zM16 5h2.5v14H16z" />
        </svg>
      </button>
      <div className="time-value date" title="Barycentric dynamical time (TDB)">
        <strong>{date}</strong>
        <span className="muted">{time}</span>
      </div>
      <button
        type="button"
        className="round"
        aria-label="Slower"
        title="Slower (↓)"
        onClick={run(() => clock.changeSpeed(-1))}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 11h14v2H5z" />
        </svg>
      </button>
      <div className="time-value speed">
        <strong>{formatDuration(speed)} / s</strong>
        <span className={slow ? 'warning' : 'muted'}>{describeAchieved(state, slow, quiet)}</span>
      </div>
      <button
        type="button"
        className="round"
        aria-label="Faster"
        title="Faster (↑)"
        onClick={run(() => clock.changeSpeed(1))}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" />
        </svg>
      </button>
    </section>
  );
}
