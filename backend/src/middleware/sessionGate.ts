import type { NextFunction, Request, Response } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "../db.js";

/**
 * Parses the dp_sid cookie from the request's Cookie header.
 */
function sessionToken(req: Request): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === "dp_sid") return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * Combines session auth (dp_sid cookie) with the optional API_TOKEN gate.
 * - A valid session cookie → set req.user and continue.
 * - A valid API_TOKEN bearer → continue (no req.user, local/dev access).
 * - Neither → 401.
 * - Both → session wins, req.user is set.
 */
export function createSessionGate(apiToken: string | undefined) {
  const expectedTokenDigest = apiToken ? createHash("sha256").update(apiToken).digest() : null;

  return (req: Request, res: Response, next: NextFunction): void => {
    // 1. Check session cookie
    const token = sessionToken(req);
    if (token) {
      const session = db
        .prepare("SELECT user_id, expires_at FROM session WHERE token = ?")
        .get(token) as { user_id: number; expires_at: string } | undefined;

      if (session && new Date(session.expires_at) > new Date()) {
        const user = db.prepare("SELECT id, provider, display_name FROM user WHERE id = ?").get(session.user_id) as
          | { id: number; provider: string; display_name: string }
          | undefined;
        if (user) {
          (req as any).user = { id: user.id, provider: user.provider, displayName: user.display_name };
          return next();
        }
      }
      // Invalid/expired session — clear the cookie and fall through to token check
      res.clearCookie("dp_sid", { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    }

    // 2. Check API_TOKEN
    if (expectedTokenDigest) {
      const match = /^Bearer\s+(.+)$/i.exec((req.get("authorization") ?? "").trim());
      if (match) {
        const providedDigest = createHash("sha256").update(match[1]).digest();
        if (timingSafeEqual(providedDigest, expectedTokenDigest)) {
          return next();
        }
      }
    }

    // 3. Neither passed
    res.status(401).json({ error: "Unauthorized" });
  };
}
