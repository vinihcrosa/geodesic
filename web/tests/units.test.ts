import { expect, test } from 'vitest';
import {
  MASS_UNITS,
  chooseUnit,
  compareMass,
  compareRadius,
  parseNumber,
  writeNumber,
  writePart,
} from '../src/ui/units';

test('numbers are read as people write them', () => {
  const written = {
    '6e24': 6e24,
    ' 5,972 ': 5972,
    '1,234,567.5': 1234567.5,
    '1,5': 1.5,
    '−3.2': -3.2,
    '5.97 × 10^24': 5.97e24,
    '6 371': 6371,
    '.5': 0.5,
  };
  for (const [text, value] of Object.entries(written)) expect(parseNumber(text), text).toBe(value);
  for (const text of ['', 'heavy', '1.2.3', '--1']) expect(parseNumber(text), text).toBeNaN();
});

test('what a field writes is read again', () => {
  for (const value of [0, 1, -0.25, 1.898e27, 3.2e-9, 149597.87, 1e7]) {
    expect(parseNumber(writeNumber(value))).toBeCloseTo(
      value,
      -Math.log10(Math.abs(value) || 1) + 6,
    );
    expect(parseNumber(writePart(value, Math.abs(value)))).toBeCloseTo(
      value,
      2 - Math.log10(Math.abs(value) || 1),
    );
  }
  expect(writePart(1e-9, 1)).toBe('0');
});

test('values are compared with the closest known body', () => {
  expect(compareMass(3.003489615450203e-6)).toBe('Like the Earth');
  expect(compareMass(6e-6)).toBe('2 × the Earth');
  expect(compareMass(10)).toBe('10 × the Sun');
  expect(compareRadius(2 * 4.6505e-3)).toBe('2 × the Sun');
  expect(compareMass(NaN)).toBe('');
  expect(chooseUnit(3e-6, MASS_UNITS).name).toBe('Earths');
  expect(chooseUnit(1e-15, MASS_UNITS).name).toBe('kg');
});
