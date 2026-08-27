import express from "express";
import { config } from "./config.js";
import { createControlRouter } from "./control.js";
import { Device } from "./db/models/Device.js";
import { Punch } from "./db/models/Punch.js";
import type { IsapiClient } from "./isapi/client.js";
import type { Poller } from "./poller.js";

/**
 * The worst failure mode is silent: the poller stops, nobody notices, and a
 * week of attendance is missing. This endpoint exists so the dashboard can
 * show "last synced X minutes ago" and go red on its own.
 */
export function startHealthServer(poller: Poller, deviceId: string, client: IsapiClient) {
  const app = express();

  // The dashboard runs in a browser on another machine on the LAN.
  app.use((_request, response, next) => {
    response.setHeader("Access-Control-Allow-Origin", config.control.allowOrigin);
    response.setHeader("Access-Control-Allow-Headers", "content-type, x-control-token");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    if (_request.method === "OPTIONS") {
      response.sendStatus(204);
      return;
    }
    next();
  });

  app.get("/health", async (_request, response) => {
    const status = poller.status;

    try {
      const [device, punchCount, latestPunch] = await Promise.all([
        Device.findById(deviceId).lean<{
          lastSuccessAt?: Date;
          lastError?: string | null;
          consecutiveFailures?: number;
        }>(),
        Punch.countDocuments({ deviceId }),
        Punch.findOne({ deviceId }).sort({ punchedAt: -1 }).lean<{ punchedAt?: Date }>(),
      ]);

      const lastSuccessAt = status.lastSuccessAt ?? device?.lastSuccessAt ?? null;
      const staleAfterMs = config.health.staleAfterMinutes * 60_000;
      const ageMs = lastSuccessAt ? Date.now() - new Date(lastSuccessAt).getTime() : null;

      const halted = status.state === "halted-auth";
      const stale = ageMs === null || ageMs > staleAfterMs;
      const healthy = !halted && !stale;

      response.status(healthy ? 200 : 503).json({
        healthy,
        state: status.state,
        // Set when polling stopped because credentials were refused. Requires
        // a human: restarting will not fix it and risks a device lockout.
        haltedOnAuth: halted,
        deviceId,
        lastSuccessAt,
        secondsSinceLastSuccess: ageMs === null ? null : Math.round(ageMs / 1000),
        staleAfterMinutes: config.health.staleAfterMinutes,
        lastCursor: status.lastCursor,
        lastError: status.lastError ?? device?.lastError ?? null,
        consecutiveFailures: status.consecutiveFailures || device?.consecutiveFailures || 0,
        punchesStored: punchCount,
        latestPunchAt: latestPunch?.punchedAt ?? null,
        writtenThisProcess: status.totalWritten,
      });
    } catch (error) {
      response.status(503).json({
        healthy: false,
        state: status.state,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.use("/control", createControlRouter({ client, poller, deviceId }));

  const server = app.listen(config.health.port, () => {
    console.log(`🩺 Health endpoint on http://localhost:${config.health.port}/health`);
    console.log(
      config.control.token
        ? `🔐 Control API on http://localhost:${config.health.port}/control`
        : "🔓 Control API disabled — set CONTROL_TOKEN to enable enrolment"
    );
  });

  return server;
}
