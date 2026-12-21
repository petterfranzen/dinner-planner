import { Router } from "express";
import { db } from "../db.js";
import { ownerId } from "../owner.js";

export const pantryRouter = Router();

// Per-user "have it" marks. Each row is owned by the signed-in user; the
// legacy NULL-owned rows (see db.ts) belong to nobody until claimed.
// GET /api/shopping-list/pantry
pantryRouter.get("/pantry", (req, res) => {
  const rows = db
    .prepare("SELECT name FROM pantry_have_user WHERE have = 1 AND user_id IS ?")
    .all(ownerId(req)) as { name: string }[];
  res.json({ names: rows.map((r) => r.name) });
});

// PUT /api/shopping-list/pantry   { name: string }
// Toggles whether the ingredient is marked "have it" for this user.
pantryRouter.put("/pantry", (req, res) => {
  const { name } = req.body;
  if (typeof name !== "string" || name.trim().length === 0) {
    return res.status(400).json({ error: "body.name must be a non-empty string" });
  }

  const owner = ownerId(req);
  const existing = db
    .prepare("SELECT have FROM pantry_have_user WHERE name = ? AND user_id IS ?")
    .get(name, owner) as { have: number } | undefined;

  if (existing) {
    const newHave = existing.have ? 0 : 1;
    db.prepare("UPDATE pantry_have_user SET have = ? WHERE name = ? AND user_id IS ?").run(
      newHave,
      name,
      owner,
    );
    return res.json({ have: newHave === 1 });
  }

  db.prepare("INSERT INTO pantry_have_user (user_id, name, have) VALUES (?, ?, 1)").run(owner, name);
  res.json({ have: true });
});

// DELETE /api/shopping-list/pantry -- clears this user's "have it" marks.
pantryRouter.delete("/pantry", (req, res) => {
  db.prepare("DELETE FROM pantry_have_user WHERE user_id IS ?").run(ownerId(req));
  res.json({});
});
