import type { Request } from "express";
import { db } from "./db.js";
import { dataOwnerOf, householdIdOf } from "./household.js";

/**
 * The user id whose rows this request may touch: the one that the signed-in
 * user's household stores its data under (see household.ts). Null for the data
 * that belongs to no user, called "the household's" here since before there were
 * users. Every query on recipes, plans and pantry marks is scoped by this. Ask
 * again after an await: the person may have joined or left a household since.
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
  return req.user ? dataOwnerOf(req.user.id) : null;
}

/** Which household that is, for a client to tell whether it is still the same one. Null without a user. */
export const householdId = (req: Request): number | null => (req.user ? householdIdOf(req.user.id) : null);

/** Most meal plan slots one user's household may keep. */
const MAX_ROWS_PER_USER = 5000;

/** True when a user may not add another row. The household has no limit. */
export function atRowLimit(
  table: "recipe" | "user_meal_plan_entry",
  owner: number | null,
  max = MAX_ROWS_PER_USER,
): boolean {
  if (owner === null) return false;
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(owner) as { n: number };
  return n >= max;
}
