import type { AcsEvent } from "./isapi/acsEvent.js";
import { fromIsapiTime } from "./isapi/time.js";
import { Punch } from "./db/models/Punch.js";

export interface IngestSummary {
  seen: number;
  written: number;
  duplicates: number;
  skipped: number;
}

function employeeNoOf(event: AcsEvent): string | null {
  const value = event.employeeNoString ?? event.employeeNo;
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

/**
 * Idempotent write of one batch.
 *
 * `$setOnInsert` on the unique `(deviceId, serialNo)` pair is the Mongo
 * equivalent of `ON CONFLICT DO NOTHING`, and it is what makes the poller's
 * overlapping window safe to replay.
 */
export async function ingestEvents(
  deviceId: string,
  events: AcsEvent[],
  offsetMinutes: number
): Promise<IngestSummary> {
  const summary: IngestSummary = {
    seen: events.length,
    written: 0,
    duplicates: 0,
    skipped: 0,
  };

  const operations = [];

  for (const event of events) {
    const punchedAt = fromIsapiTime(event.time, offsetMinutes);
    const serialNo = Number(event.serialNo);

    // Without a serial number there is no dedupe key, and without a timestamp
    // the row is useless. Both are dependable in practice; count them if not.
    if (!punchedAt || !Number.isFinite(serialNo)) {
      summary.skipped++;
      continue;
    }

    operations.push({
      updateOne: {
        filter: { deviceId, serialNo },
        update: {
          $setOnInsert: {
            deviceId,
            serialNo,
            employeeNo: employeeNoOf(event),
            punchedAt,
            major: Number(event.major) || 0,
            minor: Number(event.minor) || 0,
            raw: event,
          },
        },
        upsert: true,
      },
    });
  }

  if (operations.length === 0) return summary;

  const result = await Punch.bulkWrite(operations, { ordered: false });
  summary.written = result.upsertedCount ?? 0;
  summary.duplicates = operations.length - summary.written;

  return summary;
}
