/**
 * Time limit for one Resend email send. The Resend SDK sets no timeout of its own, so a slow or hung Resend API
 * would hold the calling job (cron sweeps, deploy requests, support replies) until the platform kills it. With
 * this signal the SDK returns its ordinary `{ error }` result after the limit instead of waiting forever, so
 * every caller's existing "send failed" path applies. Pass it as the second argument of every `emails.send`
 * (a test checks every call site).
 */
export const RESEND_SEND_TIMEOUT_MS = 15_000;

export function resendSendOptions(): { signal: AbortSignal } {
  return { signal: AbortSignal.timeout(RESEND_SEND_TIMEOUT_MS) };
}
