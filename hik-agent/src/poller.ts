import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { Device } from "./db/models/Device.js";
import { ingestEvents, type IngestSummary } from "./ingest.js";
import { fetchEvents, type AcsEvent } from "./isapi/acsEvent.js";
import type { IsapiClient } from "./isapi/client.js";
import { IsapiAuthError } from "./isapi/errors.js";
import { deriveSessions } from "./sessions.js";

const WRITE_BATCH_SIZE = 200;

export type PollerState = "idle" | "polling" | "stopped" | "halted-auth";

export interface PollerStatus {
  state: PollerState;
  lastCursor: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
  totalWritten: number;
}

/**
 * Overlapping-window poller with a persisted cursor.
 *
 * The window always reaches back further than the last success, and every
 * write is idempotent, so a missed tick, a Wi-Fi drop or a restart recovers on
 * its own without any catch-up bookkeeping.
 */
export class Poller {
  private state: PollerState = "idle";
  /**
   * Separate from `state` on purpose: a tick already in flight when stop()
   * is called finishes by writing `state`, which would otherwise erase the
   * stop and let the loop reschedule itself.
   */
  private stopRequested = false;
  private timer: NodeJS.Timeout | null = null;
  private totalWritten = 0;
  private lastError: string | null = null;
  private consecutiveFailures = 0;
  private lastCursor: Date | null = null;
  private lastSuccessAt: Date | null = null;

  constructor(
    private readonly client: IsapiClient,
    private readonly deviceId: string
  ) {}

  get status(): PollerStatus {
    return {
      state: this.state,
      lastCursor: this.lastCursor,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      consecutiveFailures: this.consecutiveFailures,
      totalWritten: this.totalWritten,
    };
  }

  start(): void {
    if (this.state === "halted-auth") return;
    this.stopRequested = false;
    this.state = "idle";
    void this.loop();
  }

  stop(): void {
    this.stopRequested = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.state !== "halted-auth") this.state = "stopped";
  }

  /** setTimeout rather than setInterval, so a slow tick never overlaps itself. */
  private stopped(): boolean {
    return this.stopRequested || this.state === "halted-auth";
  }

  private async loop(): Promise<void> {
    if (this.stopped()) return;

    try {
      await this.tick();
    } catch (error) {
      if (error instanceof IsapiAuthError) {
        this.halt(error);
        return;
      }
      // Any other failure is transient by assumption: the cursor is untouched,
      // so the next tick simply asks for a wider window.
      this.consecutiveFailures++;
      this.lastError = error instanceof Error ? error.message : String(error);
      console.error(
        `❌ Poll failed (${this.consecutiveFailures} in a row): ${this.lastError}`
      );
      await this.recordFailure();
    }

    if (this.stopped()) return;
    this.timer = setTimeout(() => void this.loop(), config.poller.intervalMs);
  }

  /**
   * A rejected credential is terminal. Retrying is what locks the device for
   * ~30 minutes and takes attendance collection down for everyone, so the
   * process stays alive with a red health check instead — a crash loop under a
   * supervisor would retry, which is exactly the wrong outcome.
   */
  /**
   * Halt from outside the poll loop — used when the credentials are refused by
   * the very first probe at startup, before polling has begun.
   */
  haltForAuth(error: IsapiAuthError): void {
    this.halt(error);
  }

  private halt(error: IsapiAuthError): void {
    this.state = "halted-auth";
    this.lastError = error.message;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;

    console.error("\n" + "=".repeat(70));
    console.error("🛑 FATAL: device rejected the credentials. Polling has STOPPED.");
    console.error(`   ${error.message}`);
    if (error.retryLoginTime !== undefined) {
      console.error(`   Attempts remaining before lockout: ${error.retryLoginTime}`);
    }
    console.error("   Fix HIK_USER / HIK_PASS and restart. Do not restart in a loop.");
    console.error("=".repeat(70) + "\n");

    void this.recordFailure();
  }

  private async recordFailure(): Promise<void> {
    try {
      await Device.updateOne(
        { _id: this.deviceId },
        {
          $set: { lastSeenAt: new Date(), lastError: this.lastError },
          $inc: { consecutiveFailures: 1 },
        }
      );
    } catch (error) {
      console.error("⚠️  Could not record failure state:", error);
    }
  }

  private async tick(): Promise<void> {
    this.state = "polling";

    const device = await Device.findById(this.deviceId).lean<{ lastCursor?: Date }>();

    // Captured before the fetch: anything punched while this tick runs falls
    // inside the next window rather than being skipped.
    const to = new Date();
    const from = this.windowStart(device?.lastCursor ?? null, to);

    const totals: IngestSummary = { seen: 0, written: 0, duplicates: 0, skipped: 0 };
    let batch: AcsEvent[] = [];

    const flush = async () => {
      if (batch.length === 0) return;
      const summary = await ingestEvents(this.deviceId, batch, config.device.tzOffsetMinutes);
      totals.seen += summary.seen;
      totals.written += summary.written;
      totals.duplicates += summary.duplicates;
      totals.skipped += summary.skipped;
      batch = [];
    };

    const searchId = randomUUID();

    for await (const event of fetchEvents(this.client, {
      startTime: from,
      endTime: to,
      searchId,
      offsetMinutes: config.device.tzOffsetMinutes,
      pageSize: config.poller.pageSize,
      pageCap: config.poller.pageCap,
    })) {
      batch.push(event);
      if (batch.length >= WRITE_BATCH_SIZE) await flush();
    }

    await flush();

    // Only now — after every page has been fetched and written — is it safe to
    // move the cursor forward.
    this.lastCursor = to;
    this.lastSuccessAt = new Date();
    this.lastError = null;
    this.consecutiveFailures = 0;
    this.totalWritten += totals.written;

    await Device.updateOne(
      { _id: this.deviceId },
      {
        $set: {
          lastCursor: to,
          lastSeenAt: this.lastSuccessAt,
          lastSuccessAt: this.lastSuccessAt,
          lastError: null,
          consecutiveFailures: 0,
        },
      }
    );

    // Derivation runs after the cursor is safely stored. It reads only from
    // `punches`, so a failure here loses nothing — the next tick redoes it.
    if (totals.written > 0) {
      try {
        const derived = await deriveSessions(this.deviceId, { from, to });
        if (derived.rowsWritten > 0) {
          console.log(
            `🧮 Derived ${derived.rowsWritten} check-in/out rows across ` +
              `${derived.daysProcessed} employee-day(s)` +
              (derived.incompleteDays.length > 0
                ? `, ${derived.incompleteDays.length} incomplete`
                : "")
          );
        }
        for (const day of derived.incompleteDays) {
          console.warn(
            `⚠️  ${day.employeeNo} on ${day.dayKey}: only one punch — no check-out recorded.`
          );
        }
      } catch (error) {
        console.error("⚠️  Session derivation failed (punches are safe):", error);
      }
    }

    if (totals.written > 0 || totals.skipped > 0) {
      console.log(
        `✅ ${from.toISOString()} → ${to.toISOString()} | ` +
          `seen ${totals.seen}, new ${totals.written}, dup ${totals.duplicates}` +
          (totals.skipped > 0 ? `, skipped ${totals.skipped}` : "")
      );
    }

    if (!this.stopRequested) this.state = "idle";
  }

  private windowStart(lastCursor: Date | null, now: Date): Date {
    const earliest = new Date(now.getTime() - config.poller.maxBackfillDays * 86_400_000);

    if (!lastCursor) return earliest;

    const overlapped = new Date(lastCursor.getTime() - config.poller.overlapMinutes * 60_000);

    // Bounded so a long outage backfills over several ticks instead of asking
    // the device for months of history in one go.
    return overlapped < earliest ? earliest : overlapped;
  }
}
