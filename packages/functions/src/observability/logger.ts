import { debug, error, info, warn, write } from 'firebase-functions/logger';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogFields {
  correlationId?: string;
  propertyId?: string;
  operation: string;
  actorUid?: string;
  actorRole?: string;
  durationMs?: number;
  outcome?: 'ok' | 'replayed' | 'rejected' | 'error' | 'ignored';
  errorCode?: string;
  bookingId?: string;
  holdId?: string;
  sessionId?: string;
  refundId?: string;
  outboxId?: string;
  amountCentavos?: number;
  count?: number;
}

const ALLOWLIST_KEYS = new Set<keyof StructuredLogFields>([
  'correlationId',
  'propertyId',
  'operation',
  'actorUid',
  'actorRole',
  'durationMs',
  'outcome',
  'errorCode',
  'bookingId',
  'holdId',
  'sessionId',
  'refundId',
  'outboxId',
  'amountCentavos',
  'count',
]);

function sanitizeFields(fields: StructuredLogFields): Record<string, string | number> {
  const safe: Record<string, string | number> = {};
  for (const key of ALLOWLIST_KEYS) {
    const val = fields[key];
    if (typeof val === 'string' || typeof val === 'number') {
      safe[key] = val;
    }
  }
  return safe;
}

/**
 * Emits structured Cloud Logging JSON payload with strict PII/secret allowlisting.
 */
export function logStructured(
  level: LogLevel,
  message: string,
  fields: StructuredLogFields,
): void {
  const payload = sanitizeFields(fields);
  switch (level) {
    case 'debug':
      debug(message, payload);
      break;
    case 'info':
      info(message, payload);
      break;
    case 'warn':
      warn(message, payload);
      break;
    case 'error':
      error(message, payload);
      break;
  }
}

/**
 * Emits a CRITICAL severity structured log entry for financial/concurrency anomalies.
 */
export function logCriticalAnomaly(message: string, fields: StructuredLogFields): void {
  write({
    severity: 'CRITICAL',
    message,
    ...sanitizeFields(fields),
  });
}
