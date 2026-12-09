import { describe, expect, it } from 'vitest';
import {
  assertCentavos,
  formatPhpFromCentavos,
  parsePhpToCentavos,
  quoteTotalCentavos,
  sumCentavos,
} from './money';

describe('PHP integer centavo money helpers', () => {
  it('assertCentavos accepts non-negative safe integers and rejects floats/negatives', () => {
    expect(assertCentavos(0)).toBe(0);
    expect(assertCentavos(350_000)).toBe(350_000);
    expect(() => assertCentavos(-1)).toThrow(RangeError);
    expect(() => assertCentavos(12.34)).toThrow(RangeError);
    expect(() => assertCentavos(Number.NaN)).toThrow(RangeError);
    expect(() => assertCentavos(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('quoteTotalCentavos multiplies integer rate and integer nights cleanly', () => {
    expect(quoteTotalCentavos(350_000, 3)).toBe(1_050_000);
    expect(() => quoteTotalCentavos(350_000, 0)).toThrow(RangeError);
    expect(() => quoteTotalCentavos(350_000.5, 2)).toThrow(RangeError);
  });

  it('sumCentavos sums validated integer centavos', () => {
    expect(sumCentavos([])).toBe(0);
    expect(sumCentavos([100_000, 250_050])).toBe(350_050);
    expect(() => sumCentavos([100_000, -50])).toThrow(RangeError);
  });

  it('formatPhpFromCentavos formats PHP currency accurately', () => {
    expect(formatPhpFromCentavos(0)).toBe('₱0.00');
    expect(formatPhpFromCentavos(350_000)).toBe('₱3,500.00');
    expect(formatPhpFromCentavos(12_345_678)).toBe('₱123,456.78');
    expect(formatPhpFromCentavos(5)).toBe('₱0.05');
  });

  it('parsePhpToCentavos parses strict peso strings into exact integer centavos without floats', () => {
    expect(parsePhpToCentavos('8500')).toBe(850_000);
    expect(parsePhpToCentavos('8,500.50')).toBe(850_050);
    expect(parsePhpToCentavos(' 2800.5 ')).toBe(280_050);
    expect(() => parsePhpToCentavos('-100')).toThrow(RangeError);
    expect(() => parsePhpToCentavos('100.123')).toThrow(RangeError);
    expect(() => parsePhpToCentavos('abc')).toThrow(RangeError);
    expect(() => parsePhpToCentavos('')).toThrow(RangeError);
  });
});
