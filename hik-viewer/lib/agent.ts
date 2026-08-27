/**
 * Client for hik-agent's control API.
 *
 * The dashboard never speaks ISAPI directly, and this is the reason: the
 * terminal is single-threaded and locks the admin account for ~30 minutes
 * after roughly five refused logins. hik-agent holds the one client that
 * serializes requests and treats a 401 as fatal; a second speaker — a Next.js
 * route handler, which can run several requests at once — would defeat both
 * protections and could take attendance collection down for half an hour.
 *
 * Runs server-side only. The token must never reach the browser.
 */

const AGENT_URL = (process.env.HIK_AGENT_URL || "http://127.0.0.1:3002").replace(/\/$/, "");
const CONTROL_TOKEN = process.env.HIK_AGENT_TOKEN || "";

export class AgentError extends Error {
  readonly status: number;
  /** The terminal's own wording — "lowFaceQuality" and friends. */
  readonly deviceReason: string | null;
  readonly haltedOnAuth: boolean;

  constructor(
    message: string,
    options: { status: number; deviceReason?: string | null; haltedOnAuth?: boolean }
  ) {
    super(message);
    this.name = "AgentError";
    this.status = options.status;
    this.deviceReason = options.deviceReason ?? null;
    this.haltedOnAuth = options.haltedOnAuth ?? false;
  }
}

export function isAgentConfigured(): boolean {
  return Boolean(CONTROL_TOKEN);
}

interface AgentRequest {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  /** Face enrolment can take several seconds on the device. */
  timeoutMs?: number;
}

export async function callAgent<T>({
  method,
  path,
  body,
  timeoutMs = 30_000,
}: AgentRequest): Promise<T> {
  if (!CONTROL_TOKEN) {
    throw new AgentError(
      "Device enrolment is not configured. Set HIK_AGENT_TOKEN in this app's .env " +
        "to the CONTROL_TOKEN from hik-agent's .env.",
      { status: 503 }
    );
  }

  let response: Response;
  try {
    response = await fetch(`${AGENT_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "x-control-token": CONTROL_TOKEN,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (cause) {
    throw new AgentError(
      `Cannot reach hik-agent at ${AGENT_URL}. It has to be running on a machine ` +
        `on the terminal's LAN for enrolment to work. ` +
        `(${cause instanceof Error ? cause.message : String(cause)})`,
      { status: 503 }
    );
  }

  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // Leave it as text; the message below still says something useful.
  }

  if (!response.ok) {
    const payload = (parsed ?? {}) as {
      error?: string;
      deviceReason?: string | null;
      haltedOnAuth?: boolean;
    };
    throw new AgentError(payload.error ?? `hik-agent returned HTTP ${response.status}`, {
      status: response.status,
      deviceReason: payload.deviceReason,
      haltedOnAuth: payload.haltedOnAuth,
    });
  }

  return parsed as T;
}

/** Whether the poller is alive, for the device page and the enrolment banner. */
export async function agentHealth(): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(`${AGENT_URL}/health`, {
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
