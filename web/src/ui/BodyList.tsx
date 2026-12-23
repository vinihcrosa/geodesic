import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { solarSystem, type KnownBody } from '../sim/systems';
import { BELT, SYSTEM, type AsteroidEntry, type Explorer } from '../universe/explorer';
import { NOTABLE_ASTEROIDS } from './body-notes';
import { swatch } from './swatch';

interface Entry {
  readonly index: number;
  readonly body: KnownBody;
}

/** The color of the asteroids of the belt. */
const ROCK = swatch({ kind: 'asteroid', mass: 0, radius: 0 });

/** The first body after the belt, in the order of the list. */
const BELT_PLACE = solarSystem.findIndex(({ id }) => id === 'jupiter');

const inBelt = (body: KnownBody | undefined) => body?.id.startsWith('asteroid-') ?? false;

/** Bodies of the user, and the asteroids of the belt that the user changed. */
const isNew = (body: KnownBody) => (body.added === true && !isBorn(body)) || inBelt(body);

/** A moon that an impact made is with the other moons of its planet. */
const isBorn = (body: KnownBody) => body.formed === true && body.parent !== null;

/** The same bodies, with each new moon after the ones that its planet already had. */
function placeBorn(entries: readonly Entry[]): readonly Entry[] {
  const order = entries.filter(({ body }) => !isBorn(body));
  for (const entry of entries.filter(({ body }) => isBorn(body))) {
    const { parent } = entry.body;
    const last = order.findLastIndex(({ body }) => body.id === parent || body.parent === parent);
    order.splice(last < 0 ? order.length : last + 1, 0, entry);
  }
  return order;
}

/** The answer to a search in the asteroid belt, or null while the names are downloaded. */
function useAsteroids(explorer: Explorer, text: string): readonly AsteroidEntry[] | null {
  const [answer, setAnswer] = useState<{ text: string; found: readonly AsteroidEntry[] } | null>(
    null,
  );
  useEffect(() => {
    if (!text) return;
    let current = true;
    void explorer
      .searchAsteroids(text)
      .catch(() => [])
      .then((found) => {
        if (current) setAnswer({ text, found });
      });
    return () => {
      current = false;
    };
  }, [explorer, text]);
  return answer?.text === text ? answer.found : null;
}

/** The best known asteroids of the belt, when they are needed. */
function useNotable(explorer: Explorer, wanted: boolean): readonly AsteroidEntry[] {
  const [notable, setNotable] = useState<readonly AsteroidEntry[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    explorer
      .listAsteroids(NOTABLE_ASTEROIDS)
      .then((entries) => {
        if (current) setNotable(entries);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [explorer, wanted]);
  return notable;
}

/**
 * The bodies in order from the Sun, with a search. Planets show their moons when they are chosen, and
 * the belt its best known asteroids.
 */
export function BodyList({
  explorer,
  focus,
  onVisit,
  onAsteroid,
  onAdd,
}: {
  explorer: Explorer;
  /** Index of the chosen body, or `SYSTEM` or `BELT`. */
  focus: number;
  onVisit: (index: number) => void;
  onAsteroid: (entry: AsteroidEntry) => void;
  onAdd: () => void;
}) {
  const { bodies } = explorer;
  const [query, setQuery] = useState('');
  const panel = useRef<HTMLElement>(null);
  // The asteroid in the center has its own row in the belt, and some places have no body.
  const all: Entry[] = bodies.flatMap((body, index) =>
    body.id && explorer.listed(index) ? [{ body, index }] : [],
  );
  const nameOf = (id: string | null) => bodies.find((body) => body.id === id)?.name ?? '';

  const words = query.trim().toLowerCase();
  const asteroids = useAsteroids(explorer, words);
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
    found ?? all.filter(({ body }) => body.kind !== 'moon' || !body.parent || body.parent === open);

  const guest = inBelt(chosen) && !explorer.listed(focus);
  const beltOpen = focus === BELT || guest;
  const notable = useNotable(explorer, beltOpen && !explorer.beltInvented);
  // An asteroid that is not in the list has a row while it is chosen.
  const other = guest && !notable.some(({ number }) => `asteroid-${number}` === chosen?.id);

  const visit = (index: number) => {
    onVisit(index);
    setQuery('');
  };
  const visitAsteroid = (entry: AsteroidEntry) => {
    onAsteroid(entry);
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

  const row = ({
    key,
    name,
    go,
    current = false,
    color,
    extra,
    nested = false,
  }: {
    key: React.Key;
    name: string;
    go: () => void;
    current?: boolean;
    color?: string;
    extra?: string | undefined;
    nested?: boolean;
  }) => (
    <li key={key} className={nested ? 'moon' : undefined}>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        onClick={(event) => {
          go();
          // After a click with the mouse, the space bar and the arrows control time again.
          if (event.detail > 0) event.currentTarget.blur();
        }}
      >
        <i aria-hidden="true" style={color ? { background: color } : undefined} />
        {name}
        {extra && <small>{extra}</small>}
      </button>
    </li>
  );
  const bodyRow = ({ body, index }: Entry) => {
    const moon = body.kind === 'moon' && body.parent !== null;
    return row({
      key: body.id,
      name: body.name,
      go: () => visit(index),
      current: index === focus,
      color: swatch(body),
      extra: found && moon ? nameOf(body.parent) : undefined,
      nested: moon && !found,
    });
  };
  const asteroidRow = (entry: AsteroidEntry) =>
    row({
      key: `asteroid-${entry.number}`,
      name: entry.name,
      go: () => visitAsteroid(entry),
      current: chosen?.id === `asteroid-${entry.number}`,
      color: ROCK,
      extra: found ? `asteroid ${entry.number}` : undefined,
      nested: !found,
    });
  const beltRows = () => [
    row({
      key: 'belt',
      name: explorer.beltInvented ? 'Belt of asteroids' : 'Asteroid belt',
      go: () => visit(BELT),
      current: focus === BELT,
    }),
    ...(beltOpen ? notable.map(asteroidRow) : []),
    beltOpen &&
      other &&
      chosen &&
      row({
        key: chosen.id,
        name: chosen.name,
        go: () => visit(focus),
        current: true,
        color: ROCK,
        nested: true,
      }),
  ];
  // Between Mars and Jupiter, or before what is left behind them.
  const beltPlace = shown.find(({ body, index }) => index >= BELT_PLACE && !isBorn(body))?.index;
  const foundBelt = found !== null && 'asteroid belt'.split(' ').some((w) => w.startsWith(words));

  return (
    <nav className="panel body-list" aria-label="Worlds" ref={panel} onKeyDown={onKeyDown}>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (!found) return;
          (document.activeElement as HTMLElement | null)?.blur();
          const [first] = found;
          if (first) visit(first.index);
          else if (foundBelt && explorer.asteroidCount > 0) visit(BELT);
          else {
            void explorer
              .searchAsteroids(words)
              .catch(() => [])
              .then(([entry]) => entry && visitAsteroid(entry));
          }
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10.5 4a6.5 6.5 0 1 0 4 11.6l4.4 4.4 1.1-1.1-4.4-4.4A6.5 6.5 0 0 0 10.5 4m0 1.6a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8" />
        </svg>
        <input
          type="search"
          placeholder="Find a world"
          aria-label="Find a planet, moon or asteroid"
          title="Search (/)"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={({ target }) => setQuery(target.value)}
        />
      </form>
      <ul>
        {!found &&
          row({
            key: 'system',
            name: 'Whole system',
            go: () => visit(SYSTEM),
            current: focus === SYSTEM,
          })}
        {placeBorn(shown.filter(({ body }) => !isNew(body))).map((entry) => [
          !found && explorer.asteroidCount > 0 && entry.index === beltPlace && beltRows(),
          bodyRow(entry),
        ])}
        {!found && explorer.beltInvented && beltRows()}
        {shown.some(({ body }) => isNew(body)) && !found && (
          <li className="group">{explorer.lesson ? 'Worlds' : 'Yours'}</li>
        )}
        {shown.filter(({ body }) => isNew(body)).map(bodyRow)}
        {foundBelt &&
          explorer.asteroidCount > 0 &&
          row({ key: 'belt', name: 'Asteroid belt', go: () => visit(BELT) })}
        {found && asteroids?.map(asteroidRow)}
      </ul>
      <p className="muted" role="status">
        {found?.length === 0 && !asteroids && 'Searching the asteroids…'}
        {found?.length === 0 &&
          asteroids?.length === 0 &&
          !foundBelt &&
          'No world with that name here.'}
      </p>
      <button type="button" className="add" title="Add a body (N)" onClick={onAdd}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" />
        </svg>
        Add a body
      </button>
    </nav>
  );
}
