import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScaleControl } from '../render/scene';
import { scenes } from '../scenes';
import type { SimulationClock } from '../sim/clock';
import { BELT, type AsteroidEntry, type Explorer, type TourState } from '../universe/explorer';
import { BodyList } from './BodyList';
import { DetailsPanel } from './DetailsPanel';
import { QualitySwitch, type QualityControl } from './QualitySwitch';
import { ScaleSwitch } from './ScaleSwitch';
import { TimeBar } from './TimeBar';

/** Time between readings of the camera, in milliseconds. */
const REFRESH = 120;

const SHORTCUTS = [
  ['Drag, or W A S D', 'Look around'],
  ['Scroll, or + −', 'Approach and move away'],
  ['Click on a world', 'Travel to it'],
  ['0 – 9', 'Sun, planets and Pluto'],
  ['H', 'Whole system'],
  ['B', 'Asteroid belt'],
  ['/', 'Search'],
  ['Space', 'Pause and continue'],
  ['↑ ↓', 'Speed of time'],
  ['→', 'One step of time'],
  ['Esc', 'Stop a journey'],
  ['U', 'Hide the interface'],
] as const;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input, select, textarea') !== null;

/** The interface of the solar system, over the image. */
export function ExplorerView({
  explorer,
  clock,
  scale,
  opening,
  quality,
  overlay,
  onOverlay,
}: {
  explorer: Explorer;
  clock: SimulationClock;
  scale: ScaleControl;
  /** Starts with the title, until the first action of the user. */
  opening: boolean;
  quality: QualityControl;
  overlay: boolean;
  onOverlay: () => void;
}) {
  const [title, setTitle] = useState(opening);
  const [hidden, setHidden] = useState(false);
  const [focus, setFocus] = useState(() => explorer.focus);
  const [mode, setMode] = useState(scale.mode);
  const [tour, setTour] = useState<TourState | null>(null);
  // Two asteroids can have the same index, one after the other.
  const [id, setId] = useState(explorer.bodies[focus]?.id);
  const root = useRef<HTMLDivElement>(null);
  const focusAtStart = useRef(new URLSearchParams(window.location.search).get('focus'));

  useEffect(() => {
    explorer.setClean(hidden);
    explorer.setPresenting(title);
  }, [explorer, title, hidden]);

  /** Reads what the camera looks at. */
  const refresh = useCallback(() => {
    const now = explorer.focus;
    setFocus(now);
    setId(now === BELT ? 'belt' : explorer.bodies[now]?.id);
  }, [explorer]);
  useEffect(() => {
    const timer = setInterval(() => {
      refresh();
      setMode(scale.mode);
      const next = explorer.tour;
      setTour((last) => (last?.step === next?.step ? last : next));
    }, REFRESH);
    return () => clearInterval(timer);
  }, [explorer, scale, refresh]);

  const name = focus === BELT ? 'Asteroid belt' : explorer.bodies[focus]?.name;
  useEffect(() => {
    document.title = title || !name ? 'Geodesic' : `${name} · Geodesic`;
  }, [name, title]);

  // The address of the page opens the same world again.
  useEffect(() => {
    if (title) return;
    const parameters = new URLSearchParams(window.location.search);
    parameters.set('scene', 'system');
    if (id) parameters.set('focus', id);
    else parameters.delete('focus');
    if (parameters.get('focus') !== focusAtStart.current) {
      for (const name of ['distance', 'phase', 'elevation']) parameters.delete(name);
    }
    window.history.replaceState(null, '', `?${parameters}`);
  }, [id, title]);

  // The title ends with any action, which also has its usual effect.
  useEffect(() => {
    if (!title) return;
    const end = (event: Event) => {
      const { key } = event as KeyboardEvent;
      if (key === 'Tab' || key === 'Shift') return;
      setTitle(false);
    };
    const stop = new AbortController();
    const { signal } = stop;
    for (const type of ['pointerdown', 'wheel', 'keydown']) {
      window.addEventListener(type, end, { signal, passive: true });
    }
    return () => stop.abort();
  }, [title]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (event.code === 'KeyU') setHidden((value) => !value);
      if (event.key === '/') {
        event.preventDefault();
        setHidden(false);
        root.current?.querySelector<HTMLElement>('input[type=search]')?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const visit = useCallback(
    (index: number) => {
      explorer.visit(index);
      refresh();
    },
    [explorer, refresh],
  );

  const visitAsteroid = useCallback(
    (entry: AsteroidEntry) => {
      explorer.visitAsteroid(entry);
      refresh();
    },
    [explorer, refresh],
  );
  const startTour = () => {
    explorer.startTour().catch((error: unknown) => console.error(error));
  };

  if (title) {
    return (
      <div className="opening">
        <h1>Geodesic</h1>
        <p>
          The solar system, moved by its own gravity.
          <br />
          Every world starts where NASA places it on 1 January 2026.
        </p>
        <button type="button" onClick={() => setTitle(false)}>
          Explore
        </button>
      </div>
    );
  }
  if (hidden) {
    return (
      <button type="button" className="show-interface" onClick={() => setHidden(false)}>
        Show the interface (U)
      </button>
    );
  }
  return (
    <div className="explorer" ref={root}>
      <header>
        <SceneMenu quality={quality} overlay={overlay} onOverlay={onOverlay} />
        <BodyList explorer={explorer} focus={focus} onVisit={visit} onAsteroid={visitAsteroid} />
      </header>
      <DetailsPanel explorer={explorer} focus={focus} mode={mode} onTour={startTour} />
      {tour && (
        <p className="tour panel" role="status">
          Through the belt, {tour.step} of {tour.steps}
          <button type="button" onClick={() => explorer.stopTour()}>
            Stop
          </button>
        </p>
      )}
      <TimeBar clock={clock} quiet />
      <footer>
        <ScaleSwitch scale={scale} />
        <Shortcuts />
        <button
          type="button"
          className="round panel"
          aria-label="Hide the interface"
          title="Hide the interface (U)"
          onClick={() => setHidden(true)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m4.6 3.4 16 16-1.2 1.2-3.2-3.2A10 10 0 0 1 12 18.5c-5 0-8.5-4-9.8-6.5a14 14 0 0 1 4-4.6L3.4 4.6zM7.4 8.6A12 12 0 0 0 4.1 12c1.3 2 4.1 4.8 7.9 4.8q1.5 0 2.9-.6l-1.7-1.7a3 3 0 0 1-3.7-3.7zM12 5.5c5 0 8.5 4 9.8 6.5a14 14 0 0 1-2.8 3.6l-1.2-1.2a12 12 0 0 0 2.1-2.4C18.6 10 15.8 7.2 12 7.2q-.9 0-1.7.2L8.9 6q1.5-.5 3.1-.5" />
          </svg>
        </button>
      </footer>
    </div>
  );
}

/** A button that opens a panel. The panel closes with Escape and when the focus leaves it. */
function Disclosure({
  className,
  label,
  button,
  children,
}: {
  className: string;
  label: string;
  button: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div
      ref={box}
      className={className}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        box.current?.querySelector('button')?.focus();
      }}
      onBlur={({ relatedTarget }) => {
        if (relatedTarget && !box.current?.contains(relatedTarget)) setOpen(false);
      }}
    >
      <button type="button" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open && <div className="panel popover">{children}</div>}
    </div>
  );
}

function SceneMenu({
  quality,
  overlay,
  onOverlay,
}: {
  quality: QualityControl;
  overlay: boolean;
  onOverlay: () => void;
}) {
  return (
    <Disclosure
      className="scene-menu"
      label="Geodesic, menu"
      button={
        <>
          Geodesic
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6.5 9 5.5 5.5L17.5 9l1.2 1.2-6.7 6.7-6.7-6.7z" />
          </svg>
        </>
      }
    >
      <h2>Scenes</h2>
      <SceneLinks technical={false} />
      <h2>Technical scenes</h2>
      <SceneLinks technical />
      <h2>Image quality</h2>
      <QualitySwitch control={quality} />
      <h2>Tools</h2>
      <ul>
        <li>
          <button type="button" aria-pressed={overlay} onClick={onOverlay}>
            {overlay ? 'Hide performance' : 'Show performance'}
          </button>
        </li>
        <li>
          <a href="https://github.com/vinihcrosa/geodesic">Source code and sources of the images</a>
        </li>
        <li>
          <a href="licenses.txt">Third-party licenses</a>
        </li>
      </ul>
    </Disclosure>
  );
}

function SceneLinks({ technical }: { technical: boolean }) {
  return (
    <ul>
      {scenes
        .filter((scene) => (scene.technical ?? false) === technical)
        .map(({ id, title, summary }) => (
          <li key={id}>
            <a
              href={id === 'system' ? './' : `?scene=${id}`}
              aria-current={id === 'system' ? 'page' : undefined}
              title={technical ? summary : undefined}
            >
              {title}
              {!technical && <small>{summary}</small>}
            </a>
          </li>
        ))}
    </ul>
  );
}

function Shortcuts() {
  return (
    <Disclosure className="shortcuts" label="Controls" button="?">
      <h2>Controls</h2>
      <dl>
        {SHORTCUTS.map(([keys, action]) => (
          <div key={keys}>
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
    </Disclosure>
  );
}
