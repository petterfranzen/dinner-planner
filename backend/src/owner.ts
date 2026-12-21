import type { Request } from "express";

/**
 * The id of the user whose data this request may touch, or null for the
 * legacy, pre-login household data.
 *
 * Set by the session gate (see middleware/sessionGate.ts). A signed-in
 * session scopes every query to that user's rows; with no login configured,
 * or under the API_TOKEN bearer, there is no user and the queries fall back
 * to the NULL-owned legacy rows - exactly the shared behaviour from before
 * there was a login.
 */
export function ownerId(req: Request): number | null {
  return req.user?.id ?? null;
}
