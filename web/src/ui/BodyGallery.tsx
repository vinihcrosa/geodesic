import { useEffect, useRef, useState } from 'react';
import { BODY_TYPES, type BodyType } from '../universe/body-types';
import { swatch } from './swatch';

const GROUPS = ['Planets', 'Stars', 'Asteroids'] as const;

/** The types of bodies that the user can add, in place of the details. */
export function BodyGallery({
  onChoose,
  onClose,
}: {
  /** The panel waits for it, and shows its error. */
  onChoose: (type: BodyType) => Promise<void>;
  onClose: () => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('li button')?.focus({ preventScroll: true });
  }, []);

  const choose = (type: BodyType) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    onChoose(type)
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  return (
    <aside
      className="panel details gallery"
      aria-label="Add a body"
      ref={panel}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      <h1>Add a body</h1>
      <p className="muted">Its gravity acts from the first moment.</p>
      {problem && (
        <p className="field-problem" role="alert">
          {problem}.
        </p>
      )}
      {GROUPS.map((group) => (
        <section key={group} aria-label={group}>
          <h2>{group}</h2>
          <ul>
            {BODY_TYPES.filter((type) => type.group === group).map((type) => (
              <li key={type.id}>
                <button type="button" onClick={() => choose(type)}>
                  <i
                    aria-hidden="true"
                    className={type.kind}
                    style={{ '--tint': swatch(type) } as React.CSSProperties}
                  />
                  <span>
                    {type.name}
                    <small>{type.summary}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="actions">
        <button type="button" className="primary" onClick={onClose}>
          Cancel
        </button>
      </p>
    </aside>
  );
}
