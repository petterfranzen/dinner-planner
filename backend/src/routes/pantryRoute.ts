import { Router } from "express";
import { db } from "../db.js";
import { atRowLimit, ownerId } from "../owner.js";

export const pantryRouter = Router();

// The same statements for the household and for a user; the user's id, when
// there is one, is always the last parameter.
const HOUSEHOLD = {
  list: "SELECT name FROM pantry_have WHERE have = 1",
  get: "SELECT have FROM pantry_have WHERE name = ?",
  update: "UPDATE pantry_have SET have = ? WHERE name = ?",
  insert: "INSERT INTO pantry_have (name, have) VALUES (?, 1)",
  clear: "DELETE FROM pantry_have",
};
const USER: typeof HOUSEHOLD = {
  list: "SELECT name FROM user_pantry_have WHERE have = 1 AND user_id = ?",
  get: "SELECT have FROM user_pantry_have WHERE name = ? AND user_id = ?",
  update: "UPDATE user_pantry_have SET have = ? WHERE name = ? AND user_id = ?",
  insert: "INSERT INTO user_pantry_have (name, have, user_id) VALUES (?, 1, ?)",
  clear: "DELETE FROM user_pantry_have WHERE user_id = ?",
};

const scope = (owner: number | null) =>
  owner === null ? { sql: HOUSEHOLD, who: [] } : { sql: USER, who: [owner] };

// GET /api/shopping-list/pantry
pantryRouter.get("/pantry", (req, res) => {
  const { sql, who } = scope(ownerId(req));
  const rows = db.prepare(sql.list).all(...who) as { name: string }[];
  res.json({ names: rows.map((r) => r.name) });
});

// PUT /api/shopping-list/pantry   { name: string }
// Toggles whether the ingredient is marked "have it".
pantryRouter.put("/pantry", (req, res) => {
  const { name } = req.body;
  if (typeof name !== "string" || name.trim().length === 0) {
    return res.status(400).json({ error: "body.name must be a non-empty string" });
  }

  const owner = ownerId(req);
  const { sql, who } = scope(owner);
  const existing = db.prepare(sql.get).get(name, ...who) as { have: number } | undefined;

  if (existing) {
    const newHave = existing.have ? 0 : 1;
    db.prepare(sql.update).run(newHave, name, ...who);
    return res.json({ have: newHave === 1 });
  }

  if (atRowLimit("user_pantry_have", owner)) {
    return res.status(429).json({ error: "Pantry limit reached - clear your marks to add more." });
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
