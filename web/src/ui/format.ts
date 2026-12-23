/** Julian day of 1970-01-01, the origin of JavaScript dates. */
const UNIX_EPOCH = 2440587.5;
const DAY = 86_400_000;

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Date and time of a Julian day, in the Gregorian calendar. */
export function formatDate(julianDay: number): { date: string; time: string } {
  const date = new Date((julianDay - UNIX_EPOCH) * DAY);
  if (Number.isNaN(date.getTime())) {
    const year = 2000 + (julianDay - 2451545) / 365.25;
    return { date: `Year ${Math.floor(year).toLocaleString('en')}`, time: '' };
  }
  return { date: dateFormat.format(date), time: timeFormat.format(date) };
}

const UNITS = [
  { days: 365.25, one: 'year', many: 'years' },
  { days: 1, one: 'day', many: 'days' },
  { days: 1 / 24, one: 'hour', many: 'hours' },
  { days: 1 / 1440, one: 'minute', many: 'minutes' },
  { days: 1 / 86_400, one: 'second', many: 'seconds' },
  { days: 1 / 86_400e3, one: 'millisecond', many: 'milliseconds' },
  { days: 1 / 86_400e6, one: 'microsecond', many: 'microseconds' },
  { days: 1 / 86_400e9, one: 'nanosecond', many: 'nanoseconds' },
] as const;

/** A duration in its largest unit, with three digits: "4 days", "1.25 years". */
export function formatDuration(days: number): string {
  // A value slightly below a unit, such as 0.99996 days, belongs to that unit.
  // Nothing is a duration too, and has seconds.
  const found = UNITS.find((unit) => days >= unit.days * 0.9995);
  const { days: size, one, many } = found ?? UNITS[days > 0 ? 7 : 4];
  const value = Number((days / size).toPrecision(3));
  return `${value.toLocaleString('en')} ${value === 1 ? one : many}`;
}

/**
 * What a clock measured, in the two units that suit the longest of the times next to it:
 * "24 min 05 s", "3 h 24 min", "12 d 07 h" or "3.214 years".
 */
export function formatElapsed(days: number, longest: number): string {
  if (longest >= 365.25) {
    const years = days / 365.25;
    return `${years.toLocaleString('en', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} years`;
  }
  const [size, large, small, parts] =
    longest >= 1
      ? ([1, 'd', 'h', 24] as const)
      : longest >= 1 / 24
        ? ([1 / 24, 'h', 'min', 60] as const)
        : ([1 / 1440, 'min', 's', 60] as const);
  // A little more, so that an exact value is not one unit less.
  const total = Math.floor((days / size) * parts + 1e-6);
  return `${Math.floor(total / parts)} ${large} ${String(total % parts).padStart(2, '0')} ${small}`;
}

const KILOMETERS_PER_AU = 149_597_870.7;
const KILOGRAMS_PER_SUN = 1.988_41e30;
const EARTH_MASS = 3.003489615450203e-6;
const SECONDS_PER_DAY = 86_400;

/** Writes a number in scientific notation with superscripts: "5.97 × 10²⁴". */
export function formatScientific(value: number, digits: number): string {
  if (value === 0 || !Number.isFinite(value)) return String(value);
  const [mantissa = '', exponent = ''] = value.toExponential(digits - 1).split('e');
  const superscript = exponent
    .replace('+', '')
    .replace('-', '⁻')
    .replace(/\d/g, (digit) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.charAt(Number(digit)));
  return `${mantissa.replace('-', '−')} × 10${superscript}`;
}

function formatNumber(value: number, digits: number): string {
  return value.toLocaleString('en', { maximumSignificantDigits: digits });
}

/** A distance given in AU, in the unit that reads better. */
export function formatDistance(distance: number): string {
  if (distance >= 0.0995) return `${formatNumber(distance, 4)} AU`;
  const kilometers = distance * KILOMETERS_PER_AU;
  if (kilometers >= 999_500) return `${formatNumber(kilometers / 1e6, 4)} million km`;
  return `${formatNumber(kilometers, 4)} km`;
}

/** The time that light needs for a distance given in AU. */
export function formatLightTime(distance: number): string {
  const minutes = distance * 8.316_746;
  return minutes < 60
    ? `${formatNumber(minutes, 3)} light-minutes`
    : `${formatNumber(minutes / 60, 3)} light-hours`;
}

/** A mass or a brightness compared with the Sun. */
export function formatSuns(value: number): string {
  const far = value >= 1e5 || (value > 0 && value < 0.001);
  const number = far ? formatScientific(value, 3) : formatNumber(value, 3);
  return `${number} ${number === '1' ? 'Sun' : 'Suns'}`;
}

/** A speed given in AU per day. */
export function formatSpeed(speed: number): string {
  return `${((speed * KILOMETERS_PER_AU) / SECONDS_PER_DAY).toFixed(3)} km/s`;
}

/** A mass given in solar masses, in kilograms and compared with the Earth. */
export function formatMass(mass: number, digits = 4): { kilograms: string; earths: string } {
  if (mass === 0) return { kilograms: 'None', earths: 'attracts nothing' };
  const earths = mass / EARTH_MASS;
  return {
    kilograms: `${formatScientific(mass * KILOGRAMS_PER_SUN, digits)} kg`,
    earths: `${earths < 0.001 ? formatScientific(earths, 3) : formatNumber(earths, 4)} × Earth`,
  };
}

/** The strength of gravity, given in m/s², in the unit that reads better. */
export function formatStrength(strength: number): string {
  if (strength >= 0.0995) return `${formatNumber(strength, 3)} m/s²`;
  if (strength >= 0.000_099_5) return `${formatNumber(strength * 1e3, 3)} mm/s²`;
  return `${formatNumber(strength * 1e6, 3)} µm/s²`;
}
