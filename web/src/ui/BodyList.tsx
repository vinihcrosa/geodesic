import { useRef, useState, type KeyboardEvent } from 'react';
import { bodyColor } from '../render/palette';
import type { KnownBody } from '../sim/systems';

interface Entry {
  readonly index: number;
  readonly body: KnownBody;
}

function swatch(id: string): string {
  // The palette is linear, and the page expects the values of the screen.
  const [r, g, b] = bodyColor(id).map((v) => Math.round(255 * Math.min(v, 1) ** (1 / 2.2)));
  return `rgb(${r} ${g} ${b})`;
}

/** The bodies in order from the Sun, with a search. Planets show their moons when they are chosen. */
export function BodyList({
  bodies,
  focus,
  onVisit,
}: {
  bodies: readonly KnownBody[];
  /** Index of the chosen body, or -1 for the whole system. */
  focus: number;
  onVisit: (index: number) => void;
}) {
  const [query, setQuery] = useState('');
  const panel = useRef<HTMLElement>(null);
  // The list has places without a body. See World.
  const all: Entry[] = bodies.flatMap((body, index) => (body.id ? [{ body, index }] : []));
  const nameOf = (id: string | null) => bodies.find((body) => body.id === id)?.name ?? '';

  const words = query.trim().toLowerCase();
  const found = words
    ? all
        .filter(({ body }) =>
          `${body.name} ${body.kind === 'moon' ? nameOf(body.parent) : ''}`
            .toLowerCase()
            .split(' ')
            .some((word) => word.startsWith(words)),
        )
        .sort(
          (a, b) =>
            Number(b.body.name.toLowerCase().startsWith(words)) -
            Number(a.body.name.toLowerCase().startsWith(words)),
        )
    : null;
  const chosen = bodies[focus];
  const open = chosen?.kind === 'moon' ? chosen.parent : (chosen?.id ?? null);
  const shown =
    found ?? all.filter(({ body }) => body.kind !== 'moon' || (body.parent === open && open));

  const visit = (index: number) => {
    onVisit(index);
    setQuery('');
  };

  /** The arrows move between the field and the rows, and do not change the speed of time. */
  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === 'Escape' && query) {
      setQuery('');
      event.stopPropagation();
      return;
    }
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    const stops = [...(panel.current?.querySelectorAll<HTMLElement>('input, li button') ?? [])];
    const now = stops.indexOf(document.activeElement as HTMLElement);
    stops[Math.min(Math.max(now + (key === 'ArrowDown' ? 1 : -1), 0), stops.length - 1)]?.focus();
  };

  const row = (index: number, name: string, body?: KnownBody) => (
    <li key={index} className={body?.kind === 'moon' && !found ? 'moon' : undefined}>
      <button
        type="button"
        aria-current={index === focus ? 'true' : undefined}
        onClick={(event) => {
          visit(index);
          // After a click with the mouse, the space bar and the arrows control time again.
          if (event.detail > 0) event.currentTarget.blur();
        }}
      >
        <i aria-hidden="true" style={body && { background: swatch(body.id) }} />
        {name}
        {found && body?.kind === 'moon' && <small>{nameOf(body.parent)}</small>}
      </button>
    </li>
  );

  return (
    <nav className="panel body-list" aria-label="Worlds" ref={panel} onKeyDown={onKeyDown}>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const first = found?.[0];
          if (!first) return;
          visit(first.index);
          (document.activeElement as HTMLElement | null)?.blur();
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10.5 4a6.5 6.5 0 1 0 4 11.6l4.4 4.4 1.1-1.1-4.4-4.4A6.5 6.5 0 0 0 10.5 4m0 1.6a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8" />
        </svg>
        <input
          type="search"
          placeholder="Find a planet or moon"
          aria-label="Find a planet or moon"
          title="Search (/)"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={({ target }) => setQuery(target.value)}
        />
      </form>
      <ul>
        {!found && row(-1, 'Whole system')}
        {shown.map(({ body, index }) => row(index, body.name, body))}
      </ul>
      <p className="muted" role="status">
        {found?.length === 0 && 'No world with that name here.'}
      </p>
    </nav>
  );
}
