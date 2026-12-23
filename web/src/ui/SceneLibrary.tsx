import { useEffect, useRef, useState } from 'react';
import type { SimulationClock } from '../sim/clock';
import { ENCOUNTERS } from '../universe/encounters';
import type { Explorer } from '../universe/explorer';
import { HEART_SCENES } from '../universe/heart';
import { HOLE_SCENES } from '../universe/hole-scenes';
import { LESSONS, lessonAddress } from '../universe/lessons';
import { formatDate } from './format';
import {
  deleteScene,
  listScenes,
  readStoredScene,
  storeScene,
  type StoredScene,
} from './scene-store';

/** Larger files are not read at all. */
const LARGEST_FILE = 40e6;

const explain = (error: unknown) => (error instanceof Error ? error.message : String(error));

function download(name: string, text: string): void {
  const address = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = address;
  link.download = `${name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'scene'}.geodesic.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 1000);
}

/** Saves the scene, opens another one, and has the ready-made ones. In place of the details. */
export function SceneLibrary({
  explorer,
  clock,
  onOpened,
  onClose,
}: {
  explorer: Explorer;
  clock: SimulationClock;
  /** The page shows another scene. */
  onOpened: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(
    () => `${explorer.lesson?.name ?? 'Solar system'}, ${formatDate(clock.state.date).date}`,
  );
  const [stored, setStored] = useState<readonly StoredScene[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const refresh = async () => setStored(await listScenes());
  useEffect(() => {
    field.current?.select();
    listScenes().then(setStored, (error: unknown) => setProblem(explain(error)));
  }, []);

  /** Runs one action at a time, and says why it was not possible. */
  const run = (action: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setNote(null);
    action()
      .then(setNote, (error: unknown) => setProblem(explain(error)))
      .finally(() => setBusy(false));
  };
  const save = () =>
    run(async () => {
      const { date } = clock.state;
      const chosen = name.trim() || 'Scene';
      const { text, saved } = await explorer.saveScene(chosen);
      await storeScene({ name: chosen, saved, date }, text);
      await refresh();
      return 'Saved in this browser';
    });
  const open = (read: () => Promise<string>) =>
    run(async () => {
      onOpened(await explorer.openScene(await read()));
      return null;
    });

  return (
    <aside
      className="panel details library"
      aria-label="Scenes"
      aria-busy={busy}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      <button type="button" className="round close" aria-label="Close" onClick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6.8 5.5 5.2 5.2 5.2-5.2 1.3 1.3-5.2 5.2 5.2 5.2-1.3 1.3-5.2-5.2-5.2 5.2-1.3-1.3 5.2-5.2-5.2-5.2z" />
        </svg>
      </button>
      <h1>Scenes</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label>
          <span className="muted">Save this moment as</span>
          <input
            ref={field}
            type="text"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          Save
        </button>
      </form>
      <p className="result" role="status">
        {note}
      </p>
      {problem && (
        <p className="field-problem" role="alert">
          {problem}.
        </p>
      )}
      <section aria-label="Your scenes">
        <h2>Your scenes</h2>
        {stored.length === 0 && (
          <p className="muted">They stay in this browser. Nothing is sent anywhere.</p>
        )}
        <ul>
          {stored.map((scene) => (
            <Entry
              key={scene.id}
              scene={scene}
              onOpen={() => open(() => readStoredScene(scene.id))}
              onExport={() =>
                run(async () => {
                  download(scene.name, await readStoredScene(scene.id));
                  return null;
                })
              }
              onDelete={() =>
                run(async () => {
                  await deleteScene(scene.id);
                  await refresh();
                  return null;
                })
              }
            />
          ))}
        </ul>
        <button type="button" className="quiet" onClick={() => picker.current?.click()}>
          Open a file…
        </button>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Scene file"
          onChange={({ target }) => {
            const file = target.files?.[0];
            target.value = ''; // The same file can be chosen again.
            if (!file) return;
            open(() => {
              if (file.size > LARGEST_FILE) throw new Error('The file is too large to be a scene');
              return file.text();
            });
          }}
        />
      </section>
      {[
        ['The heart of the galaxy', HEART_SCENES] as const,
        ['Understand gravity', LESSONS] as const,
        ['Next to a black hole', HOLE_SCENES] as const,
      ].map(([title, scenes]) => (
        <section key={title} aria-label={title}>
          <h2>{title}</h2>
          <ul>
            {scenes.map((scene) => (
              <li key={scene.id}>
                <a href={lessonAddress(scene)}>
                  {scene.name}
                  <small>{scene.summary}</small>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section aria-label="Ready to watch">
        <h2>Ready to watch</h2>
        <ul>
          <li>
            <a href="?scene=system&sun=black-hole">
              The Sun becomes a black hole
              <small>Its disk of gas gives light to the planets, which stay in their orbits</small>
            </a>
          </li>
          {ENCOUNTERS.map(({ id, name: title, summary }) => (
            <li key={id}>
              <a href={`?scene=system&encounter=${id}`}>
                {title}
                <small>{summary}</small>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}

function Entry({
  scene: { name, date },
  onOpen,
  onExport,
  onDelete,
}: {
  scene: StoredScene;
  onOpen: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <li className="asking" role="group" aria-label={`Delete ${name}`}>
        <span>Delete it for ever?</span>
        <button type="button" autoFocus onClick={() => setAsking(false)}>
          Keep
        </button>
        <button type="button" onClick={onDelete}>
          Delete
        </button>
      </li>
    );
  }
  return (
    <li>
      <button type="button" onClick={onOpen}>
        {name}
        <small>{formatDate(date).date}</small>
      </button>
      <button
        type="button"
        className="round"
        aria-label={`Save ${name} as a file`}
        title="Save as a file"
        onClick={onExport}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M11.1 4h1.8v8.2l2.9-2.9 1.3 1.3-5.1 5.1-5.1-5.1 1.3-1.3 2.9 2.9zM5 17.7h14v1.8H5z" />
        </svg>
      </button>
      <button
        type="button"
        className="round"
        aria-label={`Delete ${name}`}
        title="Delete"
        onClick={() => setAsking(true)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9.5 4h5l.8 1.5H19v1.8H5V5.5h3.7zM6.5 8.8h11l-.8 11.2H7.3zm2 1.8.5 7.6h6l.5-7.6z" />
        </svg>
      </button>
    </li>
  );
}
