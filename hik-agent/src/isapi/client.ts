import { createHash, randomBytes } from "node:crypto";
import { IsapiAuthError, IsapiNetworkError, IsapiRequestError } from "./errors.js";

const md5 = (input: string) => createHash("md5").update(input).digest("hex");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A pre-encoded request body. Needed because the face-enrolment endpoint takes
 * multipart/form-data rather than JSON, and the body has to survive being sent
 * twice — once to draw the digest challenge, once to answer it.
 */
class RawBody {
  constructor(
    readonly contentType: string,
    readonly data: Buffer
  ) {}
}

export interface MultipartPart {
  name: string;
  value: string | Buffer;
  filename?: string;
  contentType?: string;
}

/**
 * Hand-rolled multipart encoder.
 *
 * `FormData` + `fetch` would be simpler, but it streams the body, and a
 * streamed body cannot be replayed for the digest retry. It also omits the
 * per-part `Content-Length` that some Hikvision firmwares require.
 */
function encodeMultipart(boundary: string, parts: MultipartPart[]): Buffer {
  const chunks: Buffer[] = [];

  for (const part of parts) {
    const data = Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value, "utf8");
    const disposition = part.filename
      ? `form-data; name="${part.name}"; filename="${part.filename}"`
      : `form-data; name="${part.name}"`;

    chunks.push(
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: ${disposition}\r\n` +
          `Content-Type: ${part.contentType ?? "text/plain"}\r\n` +
          `Content-Length: ${data.length}\r\n\r\n`,
        "utf8"
      ),
      data,
      Buffer.from("\r\n", "utf8")
    );
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  return Buffer.concat(chunks);
}

interface Challenge {
  scheme: string;
  params: Record<string, string>;
}

export interface IsapiClientOptions {
  host: string;
  port: number;
  scheme: string;
  user: string;
  pass: string;
  /** Minimum spacing between requests — the device cannot handle concurrency. */
  requestGapMs?: number;
  timeoutMs?: number;
}

/**
 * Minimal ISAPI client with HTTP Digest auth.
 *
 * Digest is implemented here rather than pulled from a package because the
 * spec's most important safety rule needs exact control over one distinction:
 *
 *   - a 401 with no Authorization sent  -> the normal challenge, answer it once
 *   - a 401 with Authorization sent     -> credentials rejected, FATAL
 *
 * Off-the-shelf digest wrappers blur those together and retry, which is
 * precisely what locks the device for 30 minutes.
 *
 * All requests are serialized through a promise chain with a fixed gap, since
 * the terminal is single-threaded (spec section 2).
 */
export class IsapiClient {
  private readonly baseUrl: string;
  private readonly options: Required<IsapiClientOptions>;

  private challenge: Challenge | null = null;
  private nonceCount = 0;

  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(options: IsapiClientOptions) {
    this.options = {
      requestGapMs: 200,
      timeoutMs: 15_000,
      ...options,
    };
    this.baseUrl = `${options.scheme}://${options.host}:${options.port}`;
  }

  get describe(): string {
    return this.baseUrl;
  }

  async getXml(path: string): Promise<string> {
    const { body } = await this.request("GET", path);
    return typeof body === "string" ? body : JSON.stringify(body);
  }

  async getJson<T>(path: string): Promise<T> {
    const { body } = await this.request("GET", path);
    return body as T;
  }

  async postJson<T>(path: string, payload: unknown): Promise<T> {
    const { body } = await this.request("POST", path, payload);
    return body as T;
  }

  async putJson<T>(path: string, payload: unknown): Promise<T> {
    const { body } = await this.request("PUT", path, payload);
    return body as T;
  }

  async deleteJson<T>(path: string, payload?: unknown): Promise<T> {
    const { body } = await this.request("DELETE", path, payload);
    return body as T;
  }

  /** multipart/form-data POST — used only for face enrolment (FDSetUp). */
  async postMultipart<T>(path: string, parts: MultipartPart[]): Promise<T> {
    const boundary = `----hikagent${randomBytes(16).toString("hex")}`;
    const encoded = encodeMultipart(boundary, parts);
    const { body } = await this.request(
      "POST",
      path,
      new RawBody(`multipart/form-data; boundary=${boundary}`, encoded)
    );
    return body as T;
  }

  /** Serializes onto the queue, then performs the request with auth handling. */
  private request(method: string, path: string, payload?: unknown) {
    const run = this.queue.then(() => this.execute(method, path, payload));

    // Keep the chain alive after a rejection so one failure does not poison
    // every subsequent request.
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /** Holds off until `requestGapMs` has passed since the last wire request. */
  private async respectGap(): Promise<void> {
    const waitFor = this.options.requestGapMs - (Date.now() - this.lastRequestAt);
    if (waitFor > 0) await sleep(waitFor);
  }

  private async execute(
    method: string,
    path: string,
    payload?: unknown
  ): Promise<{ status: number; body: unknown }> {
    const url = `${this.baseUrl}${path}`;

    const send = async (withAuth: boolean) => {
      const headers: Record<string, string> = { Accept: "application/json, text/xml, */*" };
      if (withAuth && this.challenge) {
        headers.Authorization = this.authorization(method, path);
      }
      if (payload instanceof RawBody) headers["Content-Type"] = payload.contentType;
      else if (payload !== undefined) headers["Content-Type"] = "application/json";

      // Applied per wire request, so the digest challenge and its answer are
      // spaced too — they are two round trips to a single-threaded device.
      await this.respectGap();
      try {
        return await fetch(url, {
          method,
          headers,
          body:
            payload === undefined
              ? undefined
              : payload instanceof RawBody
                ? new Uint8Array(payload.data)
                : JSON.stringify(payload),
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
      } catch (cause) {
        throw new IsapiNetworkError(`Cannot reach device at ${this.baseUrl}${path}`, { cause });
      } finally {
        this.lastRequestAt = Date.now();
      }
    };

    // A cached challenge means the previous request authenticated fine, so the
    // first attempt already carries credentials.
    const hadCredentials = this.challenge !== null;
    let response = await send(hadCredentials);

    if (response.status === 401) {
      if (hadCredentials) {
        // Credentials were sent and refused. Do not try again.
        throw await this.authError(response, path);
      }

      const header = response.headers.get("www-authenticate");
      if (!header) {
        throw new IsapiRequestError(
          `401 from ${path} with no WWW-Authenticate header`,
          401,
          await response.text()
        );
      }

      this.challenge = parseChallenge(header);
      this.nonceCount = 0;
      response = await send(true);

      if (response.status === 401) {
        // The challenge was answered and still refused: wrong username or password.
        this.challenge = null;
        throw await this.authError(response, path);
      }
    }

    const body = await readBody(response);

    if (!response.ok) {
      throw new IsapiRequestError(
        `${method} ${path} failed with HTTP ${response.status}`,
        response.status,
        body
      );
    }

    return { status: response.status, body };
  }

  private async authError(response: Response, path: string): Promise<IsapiAuthError> {
    const body = await readBody(response);
    const details = extractLockDetails(body);

    const parts = [`Device rejected credentials on ${path}.`];
    if (details.retryLoginTime !== undefined) {
      parts.push(`${details.retryLoginTime} attempt(s) remaining before lockout.`);
    }
    if (details.lockStatus) parts.push(`lockStatus=${details.lockStatus}`);
    parts.push("Not retrying — repeated failures lock the account for ~30 minutes.");

    return new IsapiAuthError(parts.join(" "), details);
  }

  private authorization(method: string, uri: string): string {
    const challenge = this.challenge;
    if (!challenge) throw new Error("authorization() called with no challenge cached");

    if (challenge.scheme.toLowerCase() !== "digest") {
      const encoded = Buffer.from(`${this.options.user}:${this.options.pass}`).toString("base64");
      return `Basic ${encoded}`;
    }

    const { realm = "", nonce = "", qop, opaque, algorithm } = challenge.params;
    const cnonce = randomBytes(8).toString("hex");
    const nc = String(++this.nonceCount).padStart(8, "0");

    const qopModes = qop ? qop.split(",").map((mode) => mode.trim()) : [];
    const useQop = qopModes.includes("auth") ? "auth" : qopModes[0];

    const ha1 = md5(`${this.options.user}:${realm}:${this.options.pass}`);
    const ha2 = md5(`${method}:${uri}`);
    const response = useQop
      ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${useQop}:${ha2}`)
      : md5(`${ha1}:${nonce}:${ha2}`);

    const parts = [
      `username="${this.options.user}"`,
      `realm="${realm}"`,
      `nonce="${nonce}"`,
      `uri="${uri}"`,
      `response="${response}"`,
    ];
    if (algorithm) parts.push(`algorithm=${algorithm}`);
    if (useQop) parts.push(`qop=${useQop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
    if (opaque) parts.push(`opaque="${opaque}"`);

    return `Digest ${parts.join(", ")}`;
  }
}

function parseChallenge(header: string): Challenge {
  const params: Record<string, string> = {};
  for (const match of header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
    const key = match[1];
    if (key) params[key] = match[2] ?? match[3] ?? "";
  }
  return { scheme: header.split(/\s+/)[0] ?? "Digest", params };
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return "";
  try {
    return JSON.parse(text);
  } catch {
    return text; // XML endpoints, or an error page
  }
}

/** The 401 body carries lockout hints in either JSON or XML depending on endpoint. */
function extractLockDetails(body: unknown): { lockStatus?: string; retryLoginTime?: number } {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const retry = Number(record.retryLoginTime);
    return {
      lockStatus: typeof record.lockStatus === "string" ? record.lockStatus : undefined,
      retryLoginTime: Number.isFinite(retry) ? retry : undefined,
    };
  }

  if (typeof body === "string") {
    const retry = body.match(/<retryLoginTime>(\d+)<\/retryLoginTime>/)?.[1];
    const lock = body.match(/<lockStatus>([^<]*)<\/lockStatus>/)?.[1];
    return {
      lockStatus: lock,
      retryLoginTime: retry === undefined ? undefined : Number(retry),
    };
  }

  return {};
}
