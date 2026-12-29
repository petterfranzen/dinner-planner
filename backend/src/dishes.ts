import crypto from "node:crypto";
import { db } from "./db.js";
import { roomForDish } from "./photos.js";
import { DISH_STYLE, type Crop } from "./services/pictureLimits.js";
import { dishFromPhoto } from "./services/pictureProcess.js";
import { RecipeImportError } from "./services/recipePage.js";

// Every photo gets a painted picture, shown round where dishes are listed. It is made
// after the photo is saved, one at a time and in the background, so that nobody waits
// for it and nothing is lost if it fails: the app then shows the photo itself.

// When the look changes (DISH_STYLE), the ones already made are shown until each is
// painted again, after any that are missing.

interface Waiting {
  photo_id: number;
  crop: string;
  photo: Buffer;
  painted: 0 | 1;
}

/** The next to paint: those with no picture first, if there is room for one, then the newest recipes. */
const nextWaiting = () =>
  db
    .prepare(
      `SELECT rp.photo_id, COALESCE(rp.crop, '') AS crop, p.large AS photo, d.photo_id IS NOT NULL AS painted
       FROM recipe_photo rp JOIN photo p ON p.id = rp.photo_id
       LEFT JOIN dish d ON d.photo_id = rp.photo_id AND d.crop = COALESCE(rp.crop, '')
       WHERE CASE WHEN d.photo_id IS NULL THEN ? ELSE d.style NOT IN (0, ?) END
       ORDER BY painted, rp.recipe_id DESC LIMIT 1`,
    )
    .get(roomForDish() ? 1 : 0, DISH_STYLE) as Waiting | undefined;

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

/** Makes the pictures that are missing or in an old look. False when some had to wait: the line was full. */
export async function paintDishes(paint = dishFromPhoto): Promise<boolean> {
  removeUnused();
  // One without room is tried again with the next photo, or at the next start.
  for (let next = nextWaiting(); next; next = nextWaiting()) {
    const { photo_id: id, crop, photo, painted } = next;
    let file: Buffer | null = null;
    try {
      file = await paint(photo, readText(crop));
    } catch (err) {
      if (err instanceof RecipeImportError && err.status === 503) return false;
      console.error("could not paint a dish:", (err as Error).message);
    }
    if (!file && painted) {
      db.prepare("UPDATE dish SET style = 0 WHERE photo_id = ? AND crop = ?").run(id, crop); // keeps the one it has
      continue;
    }
    const hash = file && crypto.createHash("sha256").update(file).digest("base64url").slice(0, 22);
    db.prepare(
      "INSERT OR REPLACE INTO dish (photo_id, crop, hash, bytes, file, style) SELECT id, ?, ?, ?, ?, ? FROM photo WHERE id = ?",
    ).run(crop, hash, file?.length ?? 0, file, DISH_STYLE, id);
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
  db.exec("DELETE FROM dish WHERE file IS NULL; UPDATE dish SET style = 1 WHERE style = 0");
  dishesWanted();
}
