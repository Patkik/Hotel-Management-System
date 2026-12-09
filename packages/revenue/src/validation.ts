/**
 * Shared deterministic input validation helpers for @hms/revenue.
 */

export function assertNonNegativeSafeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer (got ${value})`);
  }
}

export function assertPositiveSafeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive safe integer (got ${value})`);
  }
}

export function assertUnitInterval(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`${label} must be in [0, 1] (got ${value})`);
  }
}
