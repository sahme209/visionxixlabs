/**
 * Time limits for AWS SDK clients that V19's own scheduled jobs use.
 *
 * The SDK's default HTTP handler sets no connection or idle-socket limit, so one AWS call that never
 * answers holds a cron run until the platform kills it, and every item after it waits. Spread this into
 * the client config: a connection must open within 5 seconds and the socket may sit silent for at most
 * 20 seconds (an upload that keeps sending is not cut off).
 */
export const AWS_CONNECTION_TIMEOUT_MS = 5_000;
export const AWS_IDLE_TIMEOUT_MS = 20_000;

export const AWS_REQUEST_TIMEOUTS = {
  requestHandler: { connectionTimeout: AWS_CONNECTION_TIMEOUT_MS, requestTimeout: AWS_IDLE_TIMEOUT_MS },
} as const;
