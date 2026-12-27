import { Router } from "express";
import { db } from "../db.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { ownerId } from "../owner.js";
import { RECIPE_LIMITS } from "../services/recipeLimits.js";
import { maxBytes, textError } from "../services/textLimits.js";
import { say } from "../messages.js";

export const pantryRouter = Router();

// A mark is an ingredient's name as the shopping list shows it.
const NAME_MAX = RECIPE_LIMITS.ingredientNameMax;

/** Most marks one user, or the household, may keep. */
const MARKS_MAX = 2000;

// What one request loads, whatever is stored: names no longer than a new one may
// be, and room for what the earlier cap of 5000 allowed, plus as many claimed
// from the household. Older rows outside that stay stored; "clear" still removes them.
const LISTED = `have = 1 AND OCTET_LENGTH(name) <= ${maxBytes(NAME_MAX)}`;
const LIST_LIMIT = "LIMIT 10000";

// The same statements for the household and for a user; the user's id, when
// there is one, is always the last parameter.
const HOUSEHOLD = {
  list: `SELECT name FROM pantry_have WHERE ${LISTED} ${LIST_LIMIT}`,
  size: `SELECT SUM(OCTET_LENGTH(name) + 3) AS bytes FROM pantry_have WHERE ${LISTED}`,
  get: "SELECT have FROM pantry_have WHERE name = ?",
  count: "SELECT COUNT(*) AS n FROM pantry_have",
  update: "UPDATE pantry_have SET have = ? WHERE name = ?",
  insert: "INSERT INTO pantry_have (name, have) VALUES (?, 1)",
  clear: "DELETE FROM pantry_have",
};
const USER: typeof HOUSEHOLD = {
  list: `SELECT name FROM user_pantry_have WHERE ${LISTED} AND user_id = ? ${LIST_LIMIT}`,
  size: `SELECT SUM(OCTET_LENGTH(name) + 3) AS bytes FROM user_pantry_have WHERE ${LISTED} AND user_id = ?`,
  get: "SELECT have FROM user_pantry_have WHERE name = ? AND user_id = ?",
  count: "SELECT COUNT(*) AS n FROM user_pantry_have WHERE user_id = ?",
  update: "UPDATE user_pantry_have SET have = ? WHERE name = ? AND user_id = ?",
  insert: "INSERT INTO user_pantry_have (name, have, user_id) VALUES (?, 1, ?)",
  clear: "DELETE FROM user_pantry_have WHERE user_id = ?",
};

const scope = (owner: number | null) =>
  owner === null ? { sql: HOUSEHOLD, who: [] } : { sql: USER, who: [owner] };

const roomForMarks = memoryBudget.reserve((req) => {
  const { sql, who } = scope(ownerId(req));
  const row = db.prepare(sql.size).get(...who) as { bytes: number | null } | undefined;
  return row?.bytes ?? 0;
});

// GET /api/shopping-list/pantry
pantryRouter.get("/pantry", roomForMarks, (req, res) => {
  const { sql, who } = scope(ownerId(req));
  const rows = db.prepare(sql.list).all(...who) as { name: string }[];
  res.json({ names: rows.map((r) => r.name) });
});

// PUT /api/shopping-list/pantry   { name: string, have?: boolean }
// Marks the ingredient as at home, or not. Without `have` it toggles, which is
// wrong when two people do it at once.
pantryRouter.put("/pantry", (req, res) => {
  const { name, have } = req.body;
  if (typeof name !== "string" || name.trim().length === 0) {
    return res.status(400).json({ error: "body.name must be a non-empty string" });
  }
  const nameError = textError("Ingredient name", name, NAME_MAX);
  if (nameError) return res.status(400).json({ error: nameError });
  if (have !== undefined && typeof have !== "boolean") {
    return res.status(400).json({ error: "body.have must be true or false" });
  }

  const { sql, who } = scope(ownerId(req));
  const existing = db.prepare(sql.get).get(name, ...who) as { have: number } | undefined;

  if (existing) {
    const newHave = have ?? !existing.have;
    db.prepare(sql.update).run(newHave ? 1 : 0, name, ...who);
    return res.json({ have: newHave });
  }
  if (have === false) return res.json({ have }); // nothing to take back

  // The household's marks are listed all at once too, so they have the same cap.
  const { n } = db.prepare(sql.count).get(...who) as { n: number };
  if (n >= MARKS_MAX) {
    return res.status(429).json({ error: say("Pantry limit reached - clear your marks to add more.") });
  }
  db.prepare(sql.insert).run(name, ...who);
  res.json({ have: true });
});

// DELETE /api/shopping-list/pantry -- clears all "have it" marks.
pantryRouter.delete("/pantry", (req, res) => {
  const { sql, who } = scope(ownerId(req));
  db.prepare(sql.clear).run(...who);
  res.json({});
});
