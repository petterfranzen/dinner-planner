import crypto from "node:crypto";
import { db } from "./db.js";
import { roomForDish } from "./photos.js";
import type { Crop } from "./services/pictureLimits.js";
import { dishFromPhoto } from "./services/pictureProcess.js";
import { RecipeImportError } from "./services/recipePage.js";

// Every photo gets a painted picture, shown round where dishes are listed. It is made
// after the photo is saved, one at a time and in the background, so that nobody waits
// for it and nothing is lost if it fails: the app then shows the photo itself.

interface Waiting {
  photo_id: number;
  crop: string;
}

/** Newest recipes first. */
const waiting = () =>
  db
    .prepare(
      `SELECT rp.photo_id, COALESCE(rp.crop, '') AS crop FROM recipe_photo rp
       WHERE NOT EXISTS (SELECT 1 FROM dish d WHERE d.photo_id = rp.photo_id AND d.crop = COALESCE(rp.crop, ''))
       GROUP BY 1, 2 ORDER BY MAX(rp.recipe_id) DESC`,
    )
    .all() as Waiting[];

/** Pictures of a part of the photo that no recipe shows any more. */
const removeUnused = () =>
  db.exec(
    `DELETE FROM dish WHERE NOT EXISTS
     (SELECT 1 FROM recipe_photo rp WHERE rp.photo_id = dish.photo_id AND COALESCE(rp.crop, '') = dish.crop)`,
  );

function readText(crop: string): Crop | null {
  if (!crop) return null;
  const [x, y, radius] = crop.split(",").map(Number);
  return { x, y, radius };
}

/** Makes the pictures that are missing. False when some had to wait: the line was full. */
export async function paintDishes(paint = dishFromPhoto): Promise<boolean> {
  removeUnused();
  for (const { photo_id: id, crop } of waiting()) {
    if (!roomForDish()) break; // tried again with the next photo, or at the next start
    const photo = db.prepare("SELECT large FROM photo WHERE id = ?").pluck().get(id) as Buffer | undefined;
    if (!photo) continue; // gone meanwhile
    let file: Buffer | null = null;
    try {
      file = await paint(photo, readText(crop));
    } catch (err) {
      if (err instanceof RecipeImportError && err.status === 503) return false;
      console.error("could not paint a dish:", (err as Error).message);
    }
    const hash = file && crypto.createHash("sha256").update(file).digest("base64url").slice(0, 22);
    db.prepare(
      "INSERT OR REPLACE INTO dish (photo_id, crop, hash, bytes, file) SELECT id, ?, ?, ?, ? FROM photo WHERE id = ?",
    ).run(crop, hash, file?.length ?? 0, file, id);
  }
  return true;
}

const AGAIN_MS = 60_000;
let started = false;
let working = false;
let asked = false;

/** To be called when a photo is new or shown differently. */
export function dishesWanted(): void {
  if (!started) return;
  asked = true;
  if (working) return;
  working = true;
  void (async () => {
    while (asked) {
      asked = false;
      if (!(await paintDishes())) setTimeout(dishesWanted, AGAIN_MS).unref();
    }
  })()
    .catch((err) => console.error("painting stopped:", err))
    .finally(() => (working = false));
}

/** Called once, by the running server. What failed before gets another try. */
export function startPainting(): void {
  started = true;
  db.exec("DELETE FROM dish WHERE file IS NULL");
  dishesWanted();
}
