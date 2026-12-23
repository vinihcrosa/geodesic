import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScaleControl } from '../render/scene';
import { scenes } from '../scenes';
import type { SimulationClock } from '../sim/clock';
import type { Warning } from '../sim/messages';
import type { BodyType } from '../universe/body-types';
import { BELT, type AsteroidEntry, type Explorer, type TourState } from '../universe/explorer';
import { BodyEditor } from './BodyEditor';
import { BodyGallery } from './BodyGallery';
import { BodyList } from './BodyList';
import { GravityBar, GravityLegend } from './GravityBar';
import { LaunchPanel } from './LaunchPanel';
import { ClocksPanel } from './ClocksPanel';
import { DetailsPanel } from './DetailsPanel';
import { QualitySwitch, type QualityControl } from './QualitySwitch';
import { ScaleSwitch } from './ScaleSwitch';
import { SceneLibrary } from './SceneLibrary';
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
  ['G', 'Show gravity'],
  ['/', 'Search'],
  ['N', 'Add a body: click or drag to place it'],
  ['E, Delete', 'Edit or remove it'],
  ['⌘ Z, ⇧ ⌘ Z', 'Undo and redo'],
  ['⌘ S', 'Save or open a scene'],
  ['Space', 'Pause and continue'],
  ['↑ ↓', 'Speed of time'],
  ['→', 'One step of time'],
  ['Esc', 'Stop a journey or a launch'],
  ['U', 'Hide the interface'],
] as const;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest('input, select, textarea') !== null;

/** The parts of the address that describe a scene. */
const ADDRESS = ['encounter', 'lesson', 'sun', 'count', 'speed', 'mode', 'bodies', 'paused'];

/** The address does not describe the scene anymore. */
function forgetEncounter(): void {
  const parameters = new URLSearchParams(window.location.search);
  for (const name of ADDRESS) parameters.delete(name);
  parameters.set('scene', 'system');
  window.history.replaceState(null, '', `?${parameters}`);
}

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
  const [introducing, setIntroducing] = useState(() => explorer.introducing);
  const [focus, setFocus] = useState(() => explorer.focus);
  const [mode, setMode] = useState(scale.mode);
  const [tour, setTour] = useState<TourState | null>(null);
  // Two asteroids can have the same index, one after the other.
  const [id, setId] = useState(explorer.bodies[focus]?.id);
  /** What replaces the details: the types that can be added, or the editor of a body. */
  const [adding, setAdding] = useState(false);
  const [library, setLibrary] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  /** The type of the body that waits for its place, or null. */
  const [placing, setPlacing] = useState<BodyType | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [history, setHistory] = useState(explorer.workshop.history);
  const [warnings, setWarnings] = useState(explorer.warnings);
  const [, setVersion] = useState(explorer.version);
  const { gravity } = explorer;
  /** What the address says about the views of gravity. The interface is drawn again when it changes. */
  const [views, setViews] = useState(gravity.text);
  const [, setAdjustments] = useState(0);
  const refreshGravity = useCallback(() => {
    setViews(gravity.text);
    setAdjustments((count) => count + 1);
  }, [gravity]);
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
    setVersion(explorer.version);
    if (!explorer.launcher.active) setPlacing(null);
    const next = explorer.warnings;
    setWarnings((last) => (last.join() === next.join() ? last : next));
    const { undo, redo } = explorer.workshop.history;
    setHistory((last) => (last.undo === undo && last.redo === redo ? last : { undo, redo }));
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
    if (parameters.get('scene') !== 'black-hole') parameters.set('scene', 'system');
    // A body of the user does not exist after the page is loaded again.
    if (id && !id.startsWith('added-')) parameters.set('focus', id);
    else parameters.delete('focus');
    if (parameters.get('focus') !== focusAtStart.current) {
      for (const name of ['distance', 'phase', 'elevation']) parameters.delete(name);
    }
    window.history.replaceState(null, '', `?${parameters}`);
  }, [id, title]);

  useEffect(() => {
    const parameters = new URLSearchParams(window.location.search);
    if ((parameters.get('field') ?? '') === views) return;
    if (views) parameters.set('field', views);
    else parameters.delete('field');
    const text = parameters.toString().replaceAll('%2C', ',');
    window.history.replaceState(null, '', `?${text}`);
  }, [views]);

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

  // So does the introduction of a scene. A movement of the pointer takes the camera, and otherwise it
  // continues to the first view.
  useEffect(() => {
    if (!introducing) return;
    const end = ({ key }: { key?: string }) => {
      if (key === 'Tab' || key === 'Shift') return;
      explorer.introducing = false;
      setIntroducing(false);
    };
    const stop = new AbortController();
    const { signal } = stop;
    window.addEventListener('wheel', end as EventListener, { signal, passive: true });
    window.addEventListener('pointerdown', end as EventListener, { signal });
    window.addEventListener('keydown', end, { signal });
    const timer = setInterval(() => {
      if (!explorer.introducing) setIntroducing(false);
    }, REFRESH);
    return () => {
      stop.abort();
      clearInterval(timer);
    };
  }, [introducing, explorer]);

  // Time waits while a body is edited, and continues if it was moving.
  const editor = editing !== null && editing === id;
  useEffect(() => {
    if (!editor) return;
    const { paused } = clock;
    if (paused) return;
    clock.pause();
    return () => clock.resume();
  }, [editor, clock]);

  /** Waits for a change of the bodies, and explains why it was not possible. */
  const change = useCallback(
    (action: Promise<unknown>) => {
      setMessage(null);
      action
        .catch((error: unknown) => {
          setMessage(error instanceof Error ? error.message : String(error));
        })
        .finally(refresh);
    },
    [refresh],
  );
  const travel = useCallback(
    (direction: 'undo' | 'redo') => change(explorer.workshop[direction]()),
    [change, explorer],
  );
  const cancelPlacing = useCallback(() => {
    explorer.launcher.cancel();
    setPlacing(null);
  }, [explorer]);
  const openLibrary = useCallback(() => {
    cancelPlacing();
    setEditing(null);
    setAdding(false);
    setLibrary(true);
  }, [cancelPlacing]);
  const openGallery = useCallback(() => {
    cancelPlacing();
    setLibrary(false);
    setEditing(null);
    setAdding(true);
  }, [cancelPlacing]);
  const edit = useCallback(() => {
    cancelPlacing();
    if (!explorer.workshop.canEdit(explorer.focus)) return;
    setAdding(false);
    setLibrary(false);
    setEditing(explorer.bodies[explorer.focus]?.id ?? null);
  }, [explorer, cancelPlacing]);
  const remove = useCallback(() => {
    if (!explorer.workshop.canEdit(explorer.focus)) return;
    setEditing(null);
    change(explorer.workshop.remove(explorer.focus));
  }, [change, explorer]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (title) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        setHidden(false);
        openLibrary();
        return;
      }
      if (isTyping(event.target)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        cancelPlacing();
        travel(event.shiftKey ? 'redo' : 'undo');
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'KeyN' || event.code === 'KeyE') {
        event.preventDefault(); // The letter would appear in the field that receives the focus.
        setHidden(false);
        if (event.code === 'KeyN') openGallery();
        else edit();
      }
      if (event.key === 'Escape') cancelPlacing();
      if (event.key === 'Delete' || event.key === 'Backspace') remove();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [title, travel, openGallery, openLibrary, edit, remove, cancelPlacing]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (event.code === 'KeyU') setHidden((value) => !value);
      if (event.code === 'KeyG') {
        gravity.toggle();
        refreshGravity();
      }
      if (event.key === '/') {
        event.preventDefault();
        setHidden(false);
        root.current?.querySelector<HTMLElement>('input[type=search]')?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [gravity, refreshGravity]);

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
  const choosePlace = (type: BodyType) => {
    setAdding(false);
    setMessage(null);
    try {
      explorer.launcher.begin(type);
      setPlacing(type);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const placeAutomatically = (type: BodyType) => {
    explorer.launcher.cancel();
    change(explorer.workshop.create(type.id).then(visit));
  };
  const startTour = () => {
    explorer.startTour().catch((error: unknown) => console.error(error));
  };

  /** Colors have no meaning without it, so it is also there without the rest of the interface. */
  const legend = views && (
    <div className="gravity-corner">
      Strength of gravity
      <GravityLegend controls={gravity} />
    </div>
  );
  if (title) {
    return (
      <>
        <div className="opening">
          <h1>Geodesic</h1>
          <p>
            The solar system, moved by its own gravity.
            <br />
            Every world starts where NASA places it on 1 January 2026.
          </p>
          <p className="choices">
            <button type="button" onClick={() => setTitle(false)}>
              Explore
            </button>
            <a href="?scene=black-hole">Visit a black hole</a>
          </p>
        </div>
        {legend}
      </>
    );
  }
  if (introducing && explorer.lesson) {
    const { name: heading, summary } = explorer.lesson;
    return (
      <>
        <div className="opening introduction">
          <h1>{heading}</h1>
          <p>{summary}.</p>
          <p className="choices">
            <button type="button">Explore</button>
          </p>
        </div>
        {legend}
      </>
    );
  }
  if (hidden) {
    return (
      <>
        {legend}
        <button type="button" className="show-interface" onClick={() => setHidden(false)}>
          Show the interface (U)
        </button>
      </>
    );
  }
  return (
    <div className="explorer" ref={root}>
      <header>
        <SceneMenu
          quality={quality}
          overlay={overlay}
          onOverlay={onOverlay}
          onLibrary={openLibrary}
        />
        <BodyList
          explorer={explorer}
          focus={focus}
          onVisit={visit}
          onAsteroid={visitAsteroid}
          onAdd={openGallery}
        />
      </header>
      {library ? (
        <SceneLibrary
          explorer={explorer}
          clock={clock}
          onOpened={() => {
            setLibrary(false);
            forgetEncounter();
          }}
          onClose={() => setLibrary(false)}
        />
      ) : adding ? (
        <BodyGallery onChoose={choosePlace} onClose={() => setAdding(false)} />
      ) : placing ? (
        <LaunchPanel
          launcher={explorer.launcher}
          onAutomatic={() => placeAutomatically(placing)}
          onCancel={cancelPlacing}
        />
      ) : editor ? (
        <BodyEditor
          key={id}
          explorer={explorer}
          index={focus}
          onApplied={refresh}
          onClose={() => setEditing(null)}
        />
      ) : (
        <DetailsPanel
          explorer={explorer}
          focus={focus}
          mode={mode}
          onTour={startTour}
          onEdit={edit}
          onRemove={remove}
        />
      )}
      <ClocksPanel explorer={explorer} clock={clock} />
      {views && <GravityBar controls={gravity} onChange={refreshGravity} />}
      {message && (
        <p className="message panel" role="alert">
          {message}.
          <button type="button" onClick={() => setMessage(null)}>
            Close
          </button>
        </p>
      )}
      <Caution warnings={warnings} />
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
        <History history={history} onTravel={travel} />
        <button
          type="button"
          className="round panel"
          aria-label="Scenes"
          title="Save or open a scene (⌘ S)"
          aria-pressed={library}
          onClick={() => (library ? setLibrary(false) : openLibrary())}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6.5 3.5h11v17L12 16.6l-5.5 3.9zm1.8 1.8v11.7l3.7-2.6 3.7 2.6V5.3z" />
          </svg>
        </button>
        <button
          type="button"
          className="round panel"
          aria-label="Gravity"
          title="Show gravity (G)"
          aria-pressed={views !== ''}
          onClick={() => {
            gravity.toggle();
            refreshGravity();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6M11.2 2h1.6v5.4h-1.6zm0 14.6h1.6V22h-1.6zM2 11.2h5.4v1.6H2zm14.6 0H22v1.6h-5.4zM5.5 4.4l3.8 3.8-1.1 1.1-3.8-3.8zm10.3 10.3 3.8 3.8-1.1 1.1-3.8-3.8zM18.5 4.4l1.1 1.1-3.8 3.8-1.1-1.1zM8.2 14.7l1.1 1.1-3.8 3.8-1.1-1.1z" />
          </svg>
        </button>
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

const CAUTIONS: Record<Warning, string> = {
  'comparable-holes':
    'Two black holes have similar masses. Real ones would lose energy as gravitational waves and fall toward each other.',
  'heavy-companion': 'Something heavy is very close to a black hole.',
  'too-fast': 'Something massive passes a black hole at a good part of the speed of light.',
};

/** Says that the model of a black hole is not exact now. */
function Caution({ warnings }: { warnings: readonly Warning[] }) {
  const [first] = warnings;
  return (
    <div role="status">
      {first && (
        <p className="caution panel">
          <strong>Not exact now.</strong> {CAUTIONS[first]} The model is made for one black hole and
          light bodies around it.
        </p>
      )}
    </div>
  );
}

/** Undo and redo, only when there is something to undo. */
function History({
  history: { undo, redo },
  onTravel,
}: {
  history: { readonly undo: string | null; readonly redo: string | null };
  onTravel: (direction: 'undo' | 'redo') => void;
}) {
  if (!undo && !redo) return null;
  return (
    <div className="history panel" role="group" aria-label="Changes">
      <button
        type="button"
        className="round"
        aria-label="Undo"
        disabled={!undo}
        title={undo ? `Undo: ${undo}` : undefined}
        onClick={() => onTravel('undo')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9.4 5.2 4.6 10l4.8 4.8 1.2-1.2L7.9 11H14a4 4 0 0 1 0 8h-4v1.7h4A5.7 5.7 0 0 0 14 9.3H7.9l2.7-2.9z" />
        </svg>
      </button>
      <button
        type="button"
        className="round"
        aria-label="Redo"
        disabled={!redo}
        title={redo ? `Redo: ${redo}` : undefined}
        onClick={() => onTravel('redo')}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="mirrored">
          <path d="M9.4 5.2 4.6 10l4.8 4.8 1.2-1.2L7.9 11H14a4 4 0 0 1 0 8h-4v1.7h4A5.7 5.7 0 0 0 14 9.3H7.9l2.7-2.9z" />
        </svg>
      </button>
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
  onLibrary,
}: {
  quality: QualityControl;
  overlay: boolean;
  onOverlay: () => void;
  onLibrary: () => void;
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
      <ul>
        <li>
          <a href="?scene=black-hole">
            Black hole
            <small>The heart of the galaxy, with a disk, worlds and what can happen to them</small>
          </a>
        </li>
        <li>
          <button type="button" onClick={onLibrary}>
            Save, open and collisions
            <small>Your scenes, and some that are ready to watch</small>
          </button>
        </li>
      </ul>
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
