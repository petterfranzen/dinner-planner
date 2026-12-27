import { json, Router, type Request } from "express";
import { db } from "../db.js";
import { dishesWanted } from "../dishes.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { ownerId } from "../owner.js";
import { PHOTO_SIZES, photoFile, photoOf, readCredit, removePhoto, savePhoto, setCrop, type PhotoSize } from "../photos.js";
import { MAX_DISH_BYTES, MAX_PICTURE_BYTES, MAX_STORED_BYTES, readCrop } from "../services/pictureLimits.js";
import { pictureFromUpload, TOO_LARGE_MESSAGE } from "../services/pictureProcess.js";
import { RecipeImportError } from "../services/recipePage.js";
import { say } from "../messages.js";

// Two routers, because they go before different parts of what the rest of the API
// passes through (see app.ts).

const isTheirs = (req: Request) =>
  db.prepare("SELECT 1 FROM recipe WHERE id = ? AND user_id IS ?").get(Number(req.params.id), ownerId(req)) !== undefined;
const NOT_FOUND = { error: say("Recipe not found") };

export const photoFilesRouter = Router();

// GET /api/recipes/:id/photo/:hash/small, /large and /dish (the painted one)
// The address holds the picture's hash, so what is there never changes. Private:
// only the browser may keep it, not a cache on the way, and only for this sign-in.
photoFilesRouter.get(
  "/:id/photo/:hash/:size",
  memoryBudget.reserve((req) => (({ large: MAX_STORED_BYTES, dish: MAX_DISH_BYTES }) as Record<string, number>)[req.params.size] ?? 0),
  (req, res) => {
    const { id, hash, size } = req.params;
    const file = PHOTO_SIZES.includes(size as PhotoSize) ? photoFile(Number(id), ownerId(req), hash, size as PhotoSize) : undefined;
    if (!file) return res.status(404).json({ error: say("Picture not found") });
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    res.vary("Cookie");
    res.type("image/webp").send(file);
  },
);

export const photoUploadRouter = Router();

/** A number in the address. An empty one is none, not 0. */
const part = (value: unknown) => (typeof value === "string" && value.trim() ? Number(value) : NaN);
const BAD_CROP = { error: "The part to show must be x, y and radius: parts of the picture, the radius at most 0.5." };

// PUT /api/recipes/:id/photo   the picture itself as the body; ?x=&y=&radius= for the part to show round,
// and ?site=&url= for whose it is, when it isn't their own
photoUploadRouter.put("/:id/photo", async (req, res, next) => {
  if (!isTheirs(req)) return res.status(404).json(NOT_FOUND);
  const { x, y, radius } = req.query;
  const crop = x === undefined && y === undefined && radius === undefined ? null : readCrop({ x: part(x), y: part(y), radius: part(radius) });
  if (crop === undefined) return res.status(400).json(BAD_CROP);
  const credit = readCredit(req.query.site, req.query.url);
  if (credit === undefined) return res.status(400).json({ error: say("A credit must be a site and the https address of its page.") });
  // The first bytes decide in the end; this answers an ordinary mistake sooner.
  if (!req.is("image/*")) return res.status(415).json({ error: say("Use a JPEG, PNG or WebP picture.") });
  if (Number(req.headers["content-length"]) > MAX_PICTURE_BYTES) return res.status(413).json({ error: TOO_LARGE_MESSAGE });
  try {
    const picture = await pictureFromUpload(req, ownerId(req));
    if (!isTheirs(req)) return res.status(404).json(NOT_FOUND); // deleted, or left, meanwhile
    const id = Number(req.params.id);
    const full = savePhoto(id, ownerId(req), picture, crop, credit);
    if (full) return res.status(429).json({ error: full });
    dishesWanted();
    res.json(photoOf(id));
  } catch (err) {
    if (err instanceof RecipeImportError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// PUT /api/recipes/:id/photo/crop   { x, y, radius }
photoUploadRouter.put("/:id/photo/crop", json({ limit: "1kb" }), (req, res) => {
  const crop = readCrop(req.body);
  if (!crop) return res.status(400).json(BAD_CROP);
  const id = Number(req.params.id);
  if (!setCrop(id, ownerId(req), crop)) return res.status(404).json({ error: say("Picture not found") });
  dishesWanted();
  res.json(photoOf(id));
});

photoUploadRouter.delete("/:id/photo", (req, res) => {
  if (!removePhoto(Number(req.params.id), ownerId(req))) return res.status(404).json({ error: say("Picture not found") });
  res.status(204).send();
});
