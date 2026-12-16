import { Router } from "express";
import { db } from "../db.js";

export const pantryRouter = Router();

// GET /api/shopping-list/pantry
pantryRouter.get("/pantry", (_req, res) => {
  const rows = db
    .prepare("SELECT name FROM pantry_have WHERE have = 1")
    .all() as { name: string }[];
  res.json({ names: rows.map((r) => r.name) });
});

// PUT /api/shopping-list/pantry   { name: string }
// Toggles whether the ingredient is marked "have it".
pantryRouter.put("/pantry", (req, res) => {
  const { name } = req.body;
  if (typeof name !== "string" || name.trim().length === 0) {
    return res.status(400).json({ error: "body.name must be a non-empty string" });
  }

  const existing = db
    .prepare("SELECT have FROM pantry_have WHERE name = ?")
    .get(name) as { have: number } | undefined;

  if (existing) {
    const newHave = existing.have ? 0 : 1;
    db.prepare("UPDATE pantry_have SET have = ? WHERE name = ?").run(newHave, name);
    return res.json({ have: newHave === 1 });
  }

  db.prepare("INSERT INTO pantry_have (name, have) VALUES (?, 1)").run(name);
  res.json({ have: true });
});

// DELETE /api/shopping-list/pantry -- clears all "have it" marks.
pantryRouter.delete("/pantry", (_req, res) => {
  db.prepare("DELETE FROM pantry_have").run();
  res.json({});
});
