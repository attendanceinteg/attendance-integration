/**
 * ISAPI time formatting.
 *
 * AcsEvent silently returns an empty result set — not an error — when the
 * timestamp offset is missing or wrong, so this module is the difference
 * between working and mysteriously collecting nothing.
 */

const pad = (value: number) => String(value).padStart(2, "0");

/** "+05:45" for 345. */
export function formatOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

/**
 * Renders an absolute instant as device-local wall clock with its offset:
 * `2026-08-25T09:14:22+05:45`.
 *
 * Uses UTC getters on a shifted copy so the result depends only on
 * `offsetMinutes` — never on the timezone of the machine running the poller.
 */
export function toIsapiTime(instant: Date, offsetMinutes: number): string {
  const shifted = new Date(instant.getTime() + offsetMinutes * 60_000);
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
    `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}` +
    formatOffset(offsetMinutes)
  );
}

/**
 * Parses a device timestamp into an absolute instant.
 *
 * The device normally sends a proper offset, which `Date` handles. If it ever
 * omits one, the value is interpreted at the device's configured offset rather
 * than the poller machine's — the alternative is a silent multi-hour skew.
 */
export function fromIsapiTime(value: string, offsetMinutes: number): Date | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed);
  const normalized = hasOffset ? trimmed : `${trimmed}${formatOffset(offsetMinutes)}`;

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
