/**
 * Deterministic seasonal and day-of-week PHP rate calendar resolution.
 */

export interface RateRule {
  id: string;
  categoryId?: string;
  name?: string;
  startDate: string;
  endDate: string;
  daysOfWeek?: readonly number[];
  rateCentavos?: number;
  multiplierBps?: number;
  priority: number;
}

export interface ResolveNightlyRateInput {
  baseRateCentavos: number;
  dateKey: string;
  rules: readonly RateRule[];
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function assertDateKeyUtcDay(dateKey: string): number {
  if (!DATE_KEY_PATTERN.test(dateKey)) {
    throw new RangeError(`Invalid YYYY-MM-DD dateKey: ${dateKey}`);
  }
  const [yStr, mStr, dStr] = dateKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new RangeError(`Non-existent calendar dateKey: ${dateKey}`);
  }
  return utc.getUTCDay();
}

/**
 * Resolves the nightly rate in safe integer centavos for a UTC dateKey.
 * Picks the highest priority active rule (tie-breaking by id ascending).
 */
export function resolveNightlyRateCentavos(input: ResolveNightlyRateInput): number {
  const { baseRateCentavos, dateKey, rules } = input;

  if (!Number.isSafeInteger(baseRateCentavos) || baseRateCentavos < 0) {
    throw new RangeError(`baseRateCentavos must be a non-negative safe integer (got ${baseRateCentavos})`);
  }

  const utcDay = assertDateKeyUtcDay(dateKey);

  const matching = rules.filter((rule) => {
    if (dateKey < rule.startDate || dateKey > rule.endDate) {
      return false;
    }
    if (rule.daysOfWeek !== undefined && rule.daysOfWeek.length > 0) {
      return rule.daysOfWeek.includes(utcDay);
    }
    return true;
  });

  if (matching.length === 0) {
    return baseRateCentavos;
  }

  matching.sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    return a.id.localeCompare(b.id);
  });

  const winner = matching[0]!;
  if (winner.rateCentavos !== undefined) {
    if (!Number.isSafeInteger(winner.rateCentavos) || winner.rateCentavos < 0) {
      throw new RangeError(`Rule ${winner.id} rateCentavos must be a non-negative safe integer`);
    }
    return winner.rateCentavos;
  }

  if (winner.multiplierBps !== undefined) {
    if (!Number.isSafeInteger(winner.multiplierBps) || winner.multiplierBps < 0) {
      throw new RangeError(`Rule ${winner.id} multiplierBps must be a non-negative safe integer`);
    }
    return Math.round((baseRateCentavos * winner.multiplierBps) / 10000);
  }

  return baseRateCentavos;
}
