/**
 * Control API — the only sanctioned way for the dashboard to write to the
 * terminal.
 *
 * The dashboard must NOT speak ISAPI itself. The device is single-threaded and
 * locks the admin account for ~30 minutes after roughly five refused logins,
 * so every request has to funnel through the one `IsapiClient` in this process,
 * which serializes them and treats a 401 as fatal. A second speaker would
 * defeat both protections.
 */
import { randomUUID } from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { config } from "./config.js";
import { DeviceEmployee } from "./db/models/DeviceEmployee.js";
import { syncEmployees } from "./employeeSync.js";
import type { IsapiClient } from "./isapi/client.js";
import {
  addCard,
  deleteCard,
  deleteFace,
  fetchCards,
  findFaces,
  setFace,
} from "./isapi/credentials.js";
import { IsapiAuthError, IsapiRequestError } from "./isapi/errors.js";
import { subStatusOf } from "./isapi/status.js";
import { createUser, deleteUser, getUserCount, modifyUser } from "./isapi/userInfo.js";
import type { Poller } from "./poller.js";

interface ControlDeps {
  client: IsapiClient;
  poller: Poller;
  deviceId: string;
}

/** ISO-ish datetime the device accepts in a validity window. */
const VALID_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

function requiredString(value: unknown, field: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new BadRequest(`${field} is required`);
  return text;
}

class BadRequest extends Error {}

/**
 * Turns a device-side failure into something an operator can act on.
 *
 * `subStatusCode` is the useful half — "lowFaceQuality" tells whoever is
 * enrolling to retake the photo, where a bare 500 tells them nothing.
 */
function respondToError(error: unknown, response: Response): void {
  if (error instanceof BadRequest) {
    response.status(400).json({ error: error.message });
    return;
  }

  if (error instanceof IsapiAuthError) {
    response.status(502).json({
      error: "The terminal refused the agent's credentials. Polling is halted.",
      haltedOnAuth: true,
      detail: error.message,
    });
    return;
  }

  if (error instanceof IsapiRequestError) {
    response.status(502).json({
      error: error.message,
      deviceReason: subStatusOf(error) ?? null,
    });
    return;
  }

  response.status(500).json({
    error: error instanceof Error ? error.message : String(error),
  });
}

export function createControlRouter({ client, poller, deviceId }: ControlDeps): Router {
  const router = express.Router();

  // Face photos arrive base64-encoded inside JSON, so the limit has to clear
  // the raw byte cap with room for the ~33% encoding overhead.
  router.use(express.json({ limit: Math.ceil(config.control.maxFaceImageBytes * 1.5) }));

  router.use((request, response, next) => {
    if (!config.control.token) {
      response.status(503).json({
        error:
          "Control API is disabled. Set CONTROL_TOKEN in hik-agent's .env to enable enrolment.",
      });
      return;
    }

    const presented = request.header("x-control-token");
    if (presented !== config.control.token) {
      response.status(401).json({ error: "Bad or missing x-control-token" });
      return;
    }

    // Every route below reaches the device. If credentials are already refused,
    // another attempt spends one of the few tries left before a 30-minute lock.
    if (poller.status.state === "halted-auth") {
      response.status(409).json({
        error:
          "Polling is halted because the terminal refused the agent's credentials. " +
          "Fix HIK_PASS and restart the agent before enrolling anyone.",
        haltedOnAuth: true,
      });
      return;
    }

    next();
  });

  const wrap =
    (handler: (request: Request, response: Response) => Promise<void>) =>
    (request: Request, response: Response) => {
      handler(request, response).catch((error) => respondToError(error, response));
    };

  /**
   * Re-reads the roster after any change so the dashboard sees the device's
   * own view — including the credential counts, which are the whole point:
   * `numOfFace: 0` is exactly the condition that produces anonymous punches.
   */
  const resync = async () => {
    try {
      return await syncEmployees(client);
    } catch (error) {
      if (error instanceof IsapiAuthError) throw error;
      console.error("⚠️  Post-change roster sync failed:", error);
      return null;
    }
  };

  router.get(
    "/capacity",
    wrap(async (_request, response) => {
      response.json({ deviceId, ...(await getUserCount(client)) });
    })
  );

  router.post(
    "/sync",
    wrap(async (_request, response) => {
      response.json({ ok: true, result: await syncEmployees(client) });
    })
  );

  /** The device's own view of one person, credentials included. */
  router.get(
    "/employees/:employeeNo/credentials",
    wrap(async (request, response) => {
      const employeeNo = String(request.params.employeeNo);

      const faces = await findFaces(client, employeeNo);

      const cards = [];
      for await (const card of fetchCards(client, {
        searchId: randomUUID(),
        pageSize: config.poller.pageSize,
        pageCap: 10,
        employeeNo,
      })) {
        cards.push(card);
      }

      const mirror = await DeviceEmployee.findOne({ employeeNo }).lean();

      response.json({
        employeeNo,
        onDevice: Boolean(mirror?.active),
        faces: faces.length,
        cards: cards.map((card) => ({ cardNo: card.cardNo, cardType: card.cardType })),
        raw: mirror?.raw ?? null,
      });
    })
  );

  router.post(
    "/employees",
    wrap(async (request, response) => {
      const body = request.body as Record<string, unknown>;
      const employeeNo = requiredString(body.employeeNo, "employeeNo");
      const name = requiredString(body.name, "name");

      const { beginTime, endTime } = validityWindow(body);

      await createUser(client, {
        employeeNo,
        name,
        userType: typeof body.userType === "string" ? body.userType : undefined,
        beginTime,
        endTime,
      });

      response.status(201).json({ ok: true, employeeNo, roster: await resync() });
    })
  );

  router.put(
    "/employees/:employeeNo",
    wrap(async (request, response) => {
      const employeeNo = String(request.params.employeeNo);
      const body = request.body as Record<string, unknown>;
      const name = requiredString(body.name, "name");

      const { beginTime, endTime } = validityWindow(body);

      await modifyUser(client, {
        employeeNo,
        name,
        userType: typeof body.userType === "string" ? body.userType : undefined,
        beginTime,
        endTime,
      });

      response.json({ ok: true, employeeNo, roster: await resync() });
    })
  );

  router.delete(
    "/employees/:employeeNo",
    wrap(async (request, response) => {
      const employeeNo = String(request.params.employeeNo);

      await deleteUser(client, employeeNo);

      response.json({ ok: true, employeeNo, roster: await resync() });
    })
  );

  router.post(
    "/employees/:employeeNo/face",
    wrap(async (request, response) => {
      const employeeNo = String(request.params.employeeNo);
      const body = request.body as Record<string, unknown>;
      const base64 = requiredString(body.image, "image");

      // Strip a data: URL prefix so the dashboard can send a FileReader result
      // unchanged.
      const payload = base64.replace(/^data:[^;]+;base64,/, "");
      const image = Buffer.from(payload, "base64");

      if (image.length === 0) throw new BadRequest("image is not valid base64");
      if (image.length > config.control.maxFaceImageBytes) {
        throw new BadRequest(
          `Face image is ${Math.round(image.length / 1024)}KB, over the ` +
            `${Math.round(config.control.maxFaceImageBytes / 1024)}KB limit`
        );
      }

      await setFace(client, {
        employeeNo,
        image,
        contentType: typeof body.contentType === "string" ? body.contentType : undefined,
        name: typeof body.name === "string" ? body.name : undefined,
      });

      response.json({ ok: true, employeeNo, bytes: image.length, roster: await resync() });
    })
  );

  router.delete(
    "/employees/:employeeNo/face",
    wrap(async (request, response) => {
      const employeeNo = String(request.params.employeeNo);

      await deleteFace(client, employeeNo);

      response.json({ ok: true, employeeNo, roster: await resync() });
    })
  );

  router.post(
    "/employees/:employeeNo/cards",
    wrap(async (request, response) => {
      const employeeNo = String(request.params.employeeNo);
      const body = request.body as Record<string, unknown>;
      const cardNo = requiredString(body.cardNo, "cardNo");

      await addCard(client, {
        employeeNo,
        cardNo,
        cardType: typeof body.cardType === "string" ? body.cardType : undefined,
      });

      response.status(201).json({ ok: true, employeeNo, cardNo, roster: await resync() });
    })
  );

  router.delete(
    "/employees/:employeeNo/cards/:cardNo",
    wrap(async (request, response) => {
      const cardNo = String(request.params.cardNo);

      await deleteCard(client, cardNo);

      response.json({ ok: true, cardNo, roster: await resync() });
    })
  );

  /**
   * Body-parser rejects an oversized face photo before any route runs. Without
   * this the caller gets Express's HTML error page, which a JSON client reads
   * as an unparseable response rather than as "the photo is too big".
   */
  router.use(
    (
      error: Error & { type?: string; status?: number },
      _request: Request,
      response: Response,
      next: (error?: unknown) => void
    ) => {
      if (error?.type === "entity.too.large") {
        response.status(413).json({
          error:
            `Request body is over the ${Math.round(config.control.maxFaceImageBytes / 1024)}KB ` +
            `limit. Use a smaller photo.`,
        });
        return;
      }
      if (error?.type === "entity.parse.failed") {
        response.status(400).json({ error: "Invalid JSON body" });
        return;
      }
      next(error);
    }
  );

  return router;
}

/**
 * An expired `Valid.endTime` stops a person authenticating with no visible
 * error anywhere — the terminal simply does not recognise them. Defaults are
 * deliberately wide, and anything malformed is rejected rather than passed on.
 */
function validityWindow(body: Record<string, unknown>): {
  beginTime: string;
  endTime: string;
} {
  const beginTime = typeof body.beginTime === "string" && body.beginTime.trim()
    ? body.beginTime.trim()
    : "2020-01-01T00:00:00";
  const endTime = typeof body.endTime === "string" && body.endTime.trim()
    ? body.endTime.trim()
    : "2037-12-31T23:59:59";

  for (const [field, value] of [
    ["beginTime", beginTime],
    ["endTime", endTime],
  ] as const) {
    if (!VALID_TIME.test(value)) {
      throw new BadRequest(`${field} must look like 2026-01-01T00:00:00, got "${value}"`);
    }
  }

  if (endTime <= beginTime) {
    throw new BadRequest("endTime must be after beginTime");
  }

  return { beginTime, endTime };
}
