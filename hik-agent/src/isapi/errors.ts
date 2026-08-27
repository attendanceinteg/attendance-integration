/**
 * Credentials were rejected by the device (a 401 answered *with* an
 * Authorization header).
 *
 * This is deliberately a distinct type because it must never be retried: the
 * device locks the account for ~30 minutes after roughly five failures, which
 * takes down attendance collection for everyone. See spec section 2.
 */
export class IsapiAuthError extends Error {
  readonly lockStatus?: string;
  readonly retryLoginTime?: number;

  constructor(message: string, details?: { lockStatus?: string; retryLoginTime?: number }) {
    super(message);
    this.name = "IsapiAuthError";
    this.lockStatus = details?.lockStatus;
    this.retryLoginTime = details?.retryLoginTime;
  }
}

/** Device answered, but not with success. Safe to retry on the next tick. */
export class IsapiRequestError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "IsapiRequestError";
    this.status = status;
    this.body = body;
  }
}

/** Could not reach the device at all — Wi-Fi drop, DHCP change, power cut. */
export class IsapiNetworkError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "IsapiNetworkError";
  }
}
