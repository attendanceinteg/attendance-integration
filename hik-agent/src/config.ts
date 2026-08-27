import dotenv from "dotenv";

dotenv.config();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`
    );
  }
  return value;
}

function optional(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value ? value : fallback;
}

function number(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Environment variable ${name} must be a number, got "${raw}"`);
  }
  return parsed;
}

/** "+05:45" -> 345. The device reports and expects wall-clock time at this offset. */
export function parseOffsetMinutes(offset: string): number {
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset.trim());
  if (!match) {
    throw new Error(`HIK_TZ_OFFSET must look like "+05:45", got "${offset}"`);
  }
  const [, sign, hours, minutes] = match;
  const total = Number(hours) * 60 + Number(minutes);
  return sign === "-" ? -total : total;
}

function numberList(name: string): number[] {
  const raw = process.env[name]?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isFinite(value));
}

const tzOffset = optional("HIK_TZ_OFFSET", "+05:45");

export const config = {
  device: {
    host: required("HIK_HOST"),
    port: number("HIK_PORT", 80),
    scheme: optional("HIK_SCHEME", "http"),
    user: required("HIK_USER"),
    pass: required("HIK_PASS"),
    tzOffset,
    tzOffsetMinutes: parseOffsetMinutes(tzOffset),
    /** Left undefined so startup can fall back to the device serial number. */
    id: process.env.DEVICE_ID?.trim() || undefined,
    name: optional("DEVICE_NAME", "Hikvision terminal"),
  },
  mongoUri: optional("MONGODB_URI", ""),
  poller: {
    intervalMs: number("POLL_INTERVAL_MS", 30_000),
    overlapMinutes: number("OVERLAP_MINUTES", 5),
    maxBackfillDays: number("MAX_BACKFILL_DAYS", 7),
    requestGapMs: number("REQUEST_GAP_MS", 200),
    pageSize: number("PAGE_SIZE", 30),
    pageCap: number("PAGE_CAP", 500),
  },
  employeeSync: {
    intervalMs: number("EMPLOYEE_SYNC_INTERVAL_MS", 3_600_000),
  },
  sessions: {
    /** 0 = midnight. Raise it (e.g. 4) if shifts run past midnight. */
    dayBoundaryHour: number("SESSION_DAY_BOUNDARY_HOUR", 0),
    /** Punches closer together than this are one press, not two. */
    collapseMinutes: number("SESSION_COLLAPSE_MINUTES", 2),
    /**
     * Event minor codes that must not count as attendance — failed auth and
     * the like. Empty until `npm run minor-codes` shows what this device
     * actually emits; guessing from documentation is how you silently drop
     * real punches.
     */
    excludeMinors: numberList("SESSION_EXCLUDE_MINORS"),
  },
  health: {
    port: number("HEALTH_PORT", 3002),
    staleAfterMinutes: number("STALE_AFTER_MINUTES", 5),
  },
  control: {
    /**
     * Shared secret the dashboard presents to enrol faces and cards. Empty
     * disables every write route — fail closed, because these endpoints can
     * delete a person off the terminal and there is no undo.
     */
    token: process.env.CONTROL_TOKEN?.trim() ?? "",
    /** Refuse a face photo larger than this before it reaches the device. */
    maxFaceImageBytes: number("MAX_FACE_IMAGE_BYTES", 2_000_000),
    /** Origin the dashboard is served from. "*" is fine on a closed LAN. */
    allowOrigin: optional("CONTROL_ALLOW_ORIGIN", "*"),
  },
} as const;

export type Config = typeof config;
