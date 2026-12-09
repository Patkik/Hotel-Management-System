/**
 * Safe non-negative integer PHP centavo helpers.
 * Never performs binary floating-point arithmetic on money.
 */

export function assertCentavos(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Monetary amount must be a non-negative safe integer in centavos (got ${value})`);
  }
  return value;
}

export function quoteTotalCentavos(nightlyRateCentavos: number, nights: number): number {
  assertCentavos(nightlyRateCentavos);
  if (!Number.isSafeInteger(nights) || nights < 1) {
    throw new RangeError(`nights must be a positive safe integer (got ${nights})`);
  }
  const total = nightlyRateCentavos * nights;
  return assertCentavos(total);
}

export function sumCentavos(values: readonly number[]): number {
  let acc = 0;
  for (const val of values) {
    assertCentavos(val);
    acc = assertCentavos(acc + val);
  }
  return acc;
}

export function formatPhpFromCentavos(centavos: number): string {
  assertCentavos(centavos);
  const whole = Math.floor(centavos / 100);
  const frac = centavos % 100;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fracFormatted = frac.toString().padStart(2, '0');
  return `₱${wholeFormatted}.${fracFormatted}`;
}

/**
 * Parses a decimal peso string (up to 2 decimal places) strictly into integer centavos
 * without binary floating-point arithmetic.
 */
export function parsePhpToCentavos(raw: string): number {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    throw new RangeError(`Invalid PHP currency amount: '${raw}'`);
  }
  const [wholePart = '0', fracPart = ''] = cleaned.split('.');
  const wholeCentavos = Number(wholePart) * 100;
  const fracCentavos = Number(fracPart.padEnd(2, '0'));
  const total = wholeCentavos + fracCentavos;
  return assertCentavos(total);
}
