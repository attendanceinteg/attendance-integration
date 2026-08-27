/**
 * ISAPI reports most failures with HTTP 200 and a status document in the body,
 * so an un-inspected response looks like success. Everything that mutates the
 * device goes through here.
 */
import { IsapiRequestError } from "./errors.js";

export interface IsapiStatus {
  statusCode?: number;
  statusString?: string;
  subStatusCode?: string;
  errorCode?: number;
  errorMsg?: string;
}

/**
 * `subStatusCode` carries the reason a face was refused — the difference
 * between "try a better photo" and "this person is already enrolled" — so it
 * is preserved verbatim rather than flattened into a generic message.
 */
export function assertOk(response: unknown, what: string): void {
  if (!response || typeof response !== "object") return;

  const status = response as IsapiStatus;
  if (status.statusCode === undefined && status.errorCode === undefined) return;
  if (status.statusCode === 1) return;

  const detail =
    status.subStatusCode ?? status.errorMsg ?? status.statusString ?? "unknown reason";

  throw new IsapiRequestError(`${what} failed: ${detail}`, 200, response);
}

/** The device's own wording for a refusal, for showing to whoever is enrolling. */
export function subStatusOf(error: unknown): string | undefined {
  if (error instanceof IsapiRequestError && error.body && typeof error.body === "object") {
    const status = error.body as IsapiStatus;
    return status.subStatusCode ?? status.errorMsg;
  }
  return undefined;
}
