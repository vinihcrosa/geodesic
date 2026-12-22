import { formatScientific } from './format';

export interface Unit {
  readonly name: string;
  /** Size of the unit, in the one that the simulation uses. */
  readonly size: number;
}

const KILOGRAM = 1 / 1.988_41e30;
export const KILOMETER = 1 / 149_597_870.7;
/** The Earth, which other bodies are compared with, also when it was destroyed. */
export const EARTH = { mass: 3.003489615450203e-6, radius: 6371 * KILOMETER };

export const MASS_UNITS: readonly Unit[] = [
  { name: 'kg', size: KILOGRAM },
  { name: 'Moons', size: 7.346e22 * KILOGRAM },
  { name: 'Earths', size: EARTH.mass },
  { name: 'Jupiters', size: 1.898_12e27 * KILOGRAM },
  { name: 'Suns', size: 1 },
];
export const RADIUS_UNITS: readonly Unit[] = [
  { name: 'km', size: KILOMETER },
  { name: 'Earths', size: EARTH.radius },
  { name: 'Jupiters', size: 69_911 * KILOMETER },
  { name: 'Suns', size: 695_700 * KILOMETER },
];
/** For the places of planets, and for the ones of moons around them. */
export const ASTRONOMICAL_UNIT: Unit = { name: 'AU', size: 1 };
export const THOUSAND_KILOMETERS: Unit = { name: 'thousand km', size: 1000 * KILOMETER };
export const KILOMETERS_PER_SECOND: Unit = { name: 'km/s', size: 86_400 * KILOMETER };

/** Known things, by their mass or their radius. */
const KNOWN_MASSES: readonly (readonly [name: string, mass: number])[] = [
  ['Mount Everest', 8.1e14 * KILOGRAM],
  ['Eros', 6.687e15 * KILOGRAM],
  ['Vesta', 2.59e20 * KILOGRAM],
  ['Ceres', 9.38e20 * KILOGRAM],
  ['Pluto', 1.303e22 * KILOGRAM],
  ['the Moon', 7.346e22 * KILOGRAM],
  ['Mars', 6.417e23 * KILOGRAM],
  ['the Earth', EARTH.mass],
  ['Neptune', 1.0241e26 * KILOGRAM],
  ['Jupiter', 1.898_12e27 * KILOGRAM],
  ['the Sun', 1],
];
const KNOWN_RADII: readonly (readonly [name: string, radius: number])[] = [
  ['Bennu', 0.246 * KILOMETER],
  ['Eros', 8.42 * KILOMETER],
  ['Vesta', 261.4 * KILOMETER],
  ['the Moon', 1737.4 * KILOMETER],
  ['Mars', 3389.5 * KILOMETER],
  ['the Earth', EARTH.radius],
  ['Neptune', 24_622 * KILOMETER],
  ['Jupiter', 69_911 * KILOMETER],
  ['the Sun', 695_700 * KILOMETER],
];

function compare(
  value: number,
  known: readonly (readonly [name: string, value: number])[],
  equal: string,
): string {
  if (!(value > 0) || !Number.isFinite(value)) return '';
  const apart = (other: number) => Math.abs(Math.log(value / other));
  const [name, closest] = known.reduce((a, b) => (apart(b[1]) < apart(a[1]) ? b : a));
  const times = value / closest;
  if (Math.abs(times - 1) < 0.02) return `${equal} ${name}`;
  const digits = times < 10 ? 2 : 3;
  const written =
    times >= 1e5 || times < 1e-3
      ? formatScientific(times, 2)
      : times.toLocaleString('en', { maximumSignificantDigits: digits });
  return `${written} × ${name}`;
}

/** A mass compared with the closest thing that people know: "2.3 × the Moon". */
export const compareMass = (mass: number): string => compare(mass, KNOWN_MASSES, 'Like');
export const compareRadius = (radius: number): string => compare(radius, KNOWN_RADII, 'Like');

/** The largest unit with at least some part of it in a value, so that its number is easy to read. */
export function chooseUnit(value: number, units: readonly Unit[], part = 0.1): Unit {
  const [first, ...others] = units;
  if (!first) throw new Error('There are no units');
  return others.reduce((best, unit) => (value >= part * unit.size ? unit : best), first);
}

/** A value for a text field: up to seven digits, that `parseNumber` reads. */
export function writeNumber(value: number): string {
  const short = Number(value.toPrecision(7));
  const size = Math.abs(short);
  if (size !== 0 && (size >= 1e7 || size < 1e-4)) return short.toExponential().replace('+', '');
  return String(short);
}

/** A part of a vector, shorter than `writeNumber`. The parts that nobody could notice are zero. */
export function writePart(value: number, length: number): string {
  if (Math.abs(value) < 1e-7 * length) return '0';
  if (Math.abs(value) < 1e-3) return Number(value.toPrecision(3)).toExponential();
  return String(Number(value.toPrecision(5)));
}

/** Reads a number as people write it: "6e24", "5,972", "1,5", "−3". NaN if it is not one. */
export function parseNumber(text: string): number {
  let clean = text
    .trim()
    .replace(/[\s_']/g, '')
    .replace('−', '-');
  clean = clean.replace(/[×x*]10\^?/i, 'e');
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d*)?(e[-+]?\d+)?$/i.test(clean)) clean = clean.replaceAll(',', '');
  else clean = clean.replace(',', '.');
  return clean === '' ? NaN : Number(clean);
}
