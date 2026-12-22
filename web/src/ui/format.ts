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
  { days: 0, one: 'second', many: 'seconds' },
] as const;

/** A duration in its largest unit, with three digits: "4 days", "1.25 years". */
export function formatDuration(days: number): string {
  // A value slightly below a unit, such as 0.99996 days, belongs to that unit.
  const { days: size, one, many } = UNITS.find((unit) => days >= unit.days * 0.9995) ?? UNITS[4];
  const value = Number((days / (size || 1 / 86_400)).toPrecision(3));
  return `${value.toLocaleString('en')} ${value === 1 ? one : many}`;
}
