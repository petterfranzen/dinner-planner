import type { Request } from "express";
import { db } from "./db.js";

/**
 * The id of the user whose data this request may touch, or null for the
 * household's shared data.
 *
 * Only the session gate sets req.user (see middleware/sessionGate.ts). With no
 * login configured, or under the API_TOKEN bearer, there is no user and the
 * request works on the household's rows.
 *
 * Recipes share one table, where the household's rows have a NULL user_id. Meal
 * plans and pantry marks are unique per owner, so users have their own tables
 * (user_meal_plan_entry, user_pantry_have) and the household keeps the original
 * ones, which the version before per-user data still reads and writes.
 */
export function ownerId(req: Request): number | null {
  return req.user?.id ?? null;
}

/** Most meal plan slots, and most pantry marks, one user may keep. */
const MAX_ROWS_PER_USER = 5000;

/** True when a user may not add another row. The household has no limit. */
export function atRowLimit(
  table: "recipe" | "user_meal_plan_entry" | "user_pantry_have",
  owner: number | null,
  max = MAX_ROWS_PER_USER,
): boolean {
  if (owner === null) return false;
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(owner) as { n: number };
  return n >= max;
}
