import { ApiError } from "../api/client";

/** The longest the app waits on its own before asking again, however long the server asks for. */
export const RETRY_AT_MOST_MS = 10_000;

/**
 * How long to wait before asking once more, when the server said it was too much
 * at once and named a time. null means there is nothing to wait for.
 */
export function autoRetryDelay(error: unknown): number | null {
  if (error instanceof ApiError && error.status === 503 && error.retryAfter !== null)
    return Math.min(error.retryAfter * 1000, RETRY_AT_MOST_MS);
  return null;
}
