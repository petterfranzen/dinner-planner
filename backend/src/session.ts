import crypto from "node:crypto";
import type { CookieOptions, Request, Response } from "express";
import { db } from "./db.js";
import { shortened } from "./services/textLimits.js";

export interface SessionUser {
  id: number;
  provider: string;
  displayName: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the session gate when the request carries a valid session. */
      user?: SessionUser;
    }
  }
}

// The __Host- prefix makes the browser refuse the cookie unless it is Secure,
// host-only and Path=/, so another subdomain can't plant one here.
export const SESSION_COOKIE = "__Host-dp_sid";
export const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const satisfies CookieOptions;

/** Longest display name kept; sign-in cuts a longer one (see auth.ts). */
export const DISPLAY_NAME_MAX = 200;

/** Anything that leaves a mark: not a space, a control character or one that is there to shape others. */
const VISIBLE = /[^\p{Z}\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/u;

/**
 * A name as it is stored and shown to others. Anyone can call themselves anything
 * at Google or GitHub, and characters that set the text direction would turn the
 * words around the name backwards too. A name nobody can see is no name.
 */
export const plainName = (name: string) => {
  const plain = name.replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim();
  return VISIBLE.test(plain) ? plain : "Someone";
};

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Only the hash is stored, so a leaked database holds no usable sessions. */
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export function deleteExpiredSessions(): void {
  db.prepare("DELETE FROM session WHERE expires_at <= ?").run(new Date().toISOString());
}

/** Starts a new session (always a fresh token) and sets its cookie. */
export function startSession(req: Request, res: Response, userId: number): void {
  deleteExpiredSessions();
  deleteSession(req); // the browser is about to forget this one
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO session (user_id, token, expires_at) VALUES (?, ?, ?)").run(
    userId,
    hashToken(token),
    new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  );
  res.cookie(SESSION_COOKIE, token, { ...COOKIE_OPTIONS, maxAge: SESSION_TTL_MS });
}

function deleteSession(req: Request): void {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) db.prepare("DELETE FROM session WHERE token = ?").run(hashToken(token));
}

export function endSession(req: Request, res: Response): void {
  deleteSession(req);
  res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
}

/**
 * The signed-in user, or null. A cookie that no longer matches a live session
 * is cleared, and its row deleted if it had expired.
 */
export function sessionUser(req: Request, res: Response): SessionUser | null {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.provider, ${shortened("u.display_name", DISPLAY_NAME_MAX)} AS displayName, s.expires_at AS expiresAt
       FROM session s JOIN user u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .get(hashToken(token)) as (SessionUser & { expiresAt: string }) | undefined;
  if (!row || row.expiresAt <= new Date().toISOString()) {
    endSession(req, res);
    return null;
  }
  return { id: row.id, provider: row.provider, displayName: plainName(row.displayName) };
}
