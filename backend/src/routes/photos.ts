import { Router, type Request } from "express";
import { db } from "../db.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { ownerId } from "../owner.js";
import { photoFile, photoOf, removePhoto, savePhoto } from "../photos.js";
import { MAX_STORED_BYTES } from "../services/pictureLimits.js";
import { pictureFromUpload, TOO_LARGE_MESSAGE } from "../services/pictureProcess.js";
import { MAX_PICTURE_BYTES, RecipeImportError } from "../services/recipeImport.js";

// Two routers, because they go before different parts of what the rest of the API
// passes through (see app.ts).

const isTheirs = (req: Request) =>
  db.prepare("SELECT 1 FROM recipe WHERE id = ? AND user_id IS ?").get(Number(req.params.id), ownerId(req)) !== undefined;
const NOT_FOUND = { error: "Recipe not found" };

export const photoFilesRouter = Router();

// GET /api/recipes/:id/photo/:hash/small and /large
// The address holds the picture's hash, so what is there never changes. Private:
// only the browser may keep it, not a cache on the way.
photoFilesRouter.get(
  "/:id/photo/:hash/:size",
  memoryBudget.reserve((req) => (req.params.size === "large" ? MAX_STORED_BYTES : 0)),
  (req, res) => {
    const { id, hash, size } = req.params;
    const file = size === "small" || size === "large" ? photoFile(Number(id), ownerId(req), hash, size) : undefined;
    if (!file) return res.status(404).json({ error: "Picture not found" });
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    res.type("image/webp").send(file);
  },
);

export const photoUploadRouter = Router();

// PUT /api/recipes/:id/photo   the picture itself as the body
photoUploadRouter.put("/:id/photo", async (req, res, next) => {
  if (!isTheirs(req)) return res.status(404).json(NOT_FOUND);
  // The first bytes decide in the end; this answers an ordinary mistake sooner.
  if (!req.is("image/*")) return res.status(415).json({ error: "Use a JPEG, PNG or WebP picture." });
  if (Number(req.headers["content-length"]) > MAX_PICTURE_BYTES) return res.status(413).json({ error: TOO_LARGE_MESSAGE });
  try {
    const picture = await pictureFromUpload(req, ownerId(req));
    if (!isTheirs(req)) return res.status(404).json(NOT_FOUND); // deleted, or left, meanwhile
    const id = Number(req.params.id);
    const full = savePhoto(id, ownerId(req), picture);
    if (full) return res.status(429).json({ error: full });
    const { fromPage: _fromPage, ...photo } = photoOf(id)!;
    res.json({ ...photo, credit: null });
  } catch (err) {
    if (err instanceof RecipeImportError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

photoUploadRouter.delete("/:id/photo", (req, res) => {
  if (!removePhoto(Number(req.params.id), ownerId(req))) return res.status(404).json({ error: "Picture not found" });
  res.status(204).send();
});
