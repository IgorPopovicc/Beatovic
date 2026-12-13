/**
 * The API serialises LocalDateTime values (order dates, discount windows) without a zone, on the
 * backend's UTC clock. `new Date()` would read such a string as browser-local time, which shifts
 * it by the local offset. Values that already carry a zone (OffsetDateTime) are left untouched.
 */
export function parseApiDateTime(value: unknown): Date | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  const isDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw);
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const date = new Date(isDateTime && !hasZone ? `${raw}Z` : raw);
  return Number.isNaN(date.getTime()) ? null : date;
}
