import crypto from "node:crypto";
import { db } from "./db.js";
import type { Crop, Picture } from "./services/pictureLimits.js";
import { say } from "./messages.js";

/** Bytes of pictures one user's household may keep: room for about 160. */
const HOUSEHOLD_DEFAULT = 50 * 1024 * 1024;

// The backups are on the same disk and each holds the pictures too: up to 19 copies
// (see deploy/README.md), so this is 4 GB with all of them.
const TOTAL_DEFAULT = 200 * 1024 * 1024;

function limit(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

export interface Photo {
  small: string;
  large: string;
  /** The painted picture. Null: it couldn't be made. Absent: it is being made. */
  dish?: string | null;
  /** Whether someone has said which part of it to show round. */
  cropped: boolean;
  width: number;
  height: number;
  /** Where it came from, for one that isn't a member's own, such as a starter recipe's. */
  credit: Credit | null;
}

/** Whose picture it is and under what licence, as one line, and the page that says so. */
export interface Credit {
  site: string;
  url: string;
}

/** A credit as it was sent. Null: none. Undefined: it can't be used. */
export function readCredit(site: unknown, url: unknown): Credit | null | undefined {
  if (site === undefined && url === undefined) return null;
  if (typeof site !== "string" || typeof url !== "string") return undefined;
  const line = site.replace(/\p{Bidi_Control}/gu, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (!line || line.length > 200 || !URL.canParse(url)) return undefined;
  const page = new URL(url);
  return page.protocol === "https:" && page.href.length <= 500 && !page.username && !page.password ? { site: line, url: page.href } : undefined;
}

export interface PhotoRow {
  photo_hash: string | null;
  photo_width: number;
  photo_height: number;
  photo_crop: string | null;
  photo_credit: string | null;
  dish_bytes: number | null;
  dish_hash: string | null;
}

/** For a query on `recipe r`. */
export const PHOTO_COLUMNS = "p.hash AS photo_hash, p.width AS photo_width, p.height AS photo_height, rp.crop AS photo_crop, rp.credit AS photo_credit, d.bytes AS dish_bytes, d.hash AS dish_hash";
/** The painted picture of the photo in `recipe_photo rp`. */
const DISH_JOIN = "LEFT JOIN dish d ON d.photo_id = rp.photo_id AND d.crop = COALESCE(rp.crop, '')";
export const PHOTO_JOIN = `LEFT JOIN recipe_photo rp ON rp.recipe_id = r.id LEFT JOIN photo p ON p.id = rp.photo_id ${DISH_JOIN}`;
/** Bytes a recipe's photo adds to a response, besides its credit. */
export const PHOTO_BYTES = 300;
/** Bytes kept free for a painted picture that isn't made yet. Those of real recipe cards are 45 to 76 kB. */
const DISH_ROOM = 80 * 1024;

/** Takes the columns above out of a row and puts the photo, or null, in their place. */
export function withPhoto<T extends PhotoRow & { id: number }>(row: T): Omit<T, keyof PhotoRow> & { photo: Photo | null } {
  const { photo_hash: hash, photo_width: width, photo_height: height, photo_crop: crop, photo_credit: credit, dish_bytes: made, dish_hash: dishHash, ...rest } = row;
  if (hash === null) return { ...rest, photo: null };
  const at = (file: string, size: string) => `/api/recipes/${row.id}/photo/${file}/${size}`;
  const dish = made === null ? {} : { dish: dishHash && at(dishHash, "dish") };
  return { ...rest, photo: { small: at(hash, "small"), large: at(hash, "large"), ...dish, cropped: crop !== null, width, height, credit: credit === null ? null : (JSON.parse(credit) as Credit) } };
}

export function photoOf(recipeId: number): Photo | null {
  const row = db
    .prepare(`SELECT r.id, ${PHOTO_COLUMNS} FROM recipe r ${PHOTO_JOIN} WHERE r.id = ?`)
    .get(recipeId) as (PhotoRow & { id: number }) | undefined;
  return row ? withPhoto(row).photo : null;
}

export const PHOTO_SIZES = ["small", "large", "dish"] as const;
export type PhotoSize = (typeof PHOTO_SIZES)[number];

/** The file at a photo's address, or undefined unless it is this owner's recipe's. */
export function photoFile(recipeId: number, owner: number | null, hash: string, size: PhotoSize): Buffer | undefined {
  const [file, itsHash] = size === "dish" ? ["d.file", "d.hash"] : [`p.${size}`, "p.hash"];
  return db
    .prepare(`SELECT ${file} FROM recipe r ${PHOTO_JOIN} WHERE r.id = ? AND r.user_id IS ? AND ${itsHash} = ?`)
    .pluck()
    .get(recipeId, owner, hash) as Buffer | undefined;
}

const cropText = ({ x, y, radius }: Crop) => [x, y, radius].map((part) => Number(part.toFixed(4))).join(",");

/** Says which part of a recipe's photo to show round. False when there is no such photo. */
export function setCrop(recipeId: number, owner: number | null, crop: Crop): boolean {
  const { changes } = db
    .prepare("UPDATE recipe_photo SET crop = ? WHERE recipe_id = (SELECT id FROM recipe WHERE id = ? AND user_id IS ?)")
    .run(cropText(crop), recipeId, owner);
  return changes > 0;
}

class NoRoom extends Error {}

const totalBytes = () => db.prepare("SELECT (SELECT COALESCE(SUM(bytes), 0) FROM photo) + (SELECT COALESCE(SUM(bytes), 0) FROM dish)").pluck().get() as number;

/** Whether another painted picture fits on this server. */
export const roomForDish = () => totalBytes() + DISH_ROOM <= limit("MAX_PHOTO_BYTES_TOTAL", TOTAL_DEFAULT);

/** Why the household has no room for this picture on this recipe, or null when it has. */
function householdRoomError(recipeId: number, owner: number | null, bytes: number): string | null {
  if (owner === null) return null; // no cap, as for recipes (see owner.ts)
  const theirs = db
    .prepare(
      `SELECT COALESCE(SUM(p.bytes + COALESCE(d.bytes, ${DISH_ROOM})), 0) FROM recipe r JOIN recipe_photo rp ON rp.recipe_id = r.id
       JOIN photo p ON p.id = rp.photo_id ${DISH_JOIN} WHERE r.user_id = ? AND r.id <> ?`,
    )
    .pluck()
    .get(owner, recipeId) as number;
  return theirs + bytes + DISH_ROOM > limit("MAX_PHOTO_BYTES_PER_HOUSEHOLD", HOUSEHOLD_DEFAULT)
    ? say("Your picture storage is full. Remove some pictures to add more.")
    : null;
}

/** Gives a recipe this picture, in place of any it had. Returns why not, or null once it is stored. */
export function savePhoto(recipeId: number, owner: number | null, picture: Picture, crop: Crop | null = null, credit: Credit | null = null): string | null {
  const { width, height, small, large } = picture;
  const save = db.transaction(() => {
    const error = householdRoomError(recipeId, owner, small.length + large.length);
    if (error) throw new NoRoom(error);
    const before = totalBytes();
    const hash = crypto.createHash("sha256").update(large).digest("base64url").slice(0, 22);
    db.prepare("DELETE FROM recipe_photo WHERE recipe_id = ?").run(recipeId);
    db.prepare(
      `INSERT INTO photo (hash, width, height, bytes, small, large) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (hash) DO NOTHING`,
    ).run(hash, width, height, small.length + large.length, small, large);
    db.prepare("INSERT INTO recipe_photo (recipe_id, photo_id, crop, credit) SELECT ?, id, ?, ? FROM photo WHERE hash = ?").run(recipeId, crop && cropText(crop), credit && JSON.stringify(credit), hash);
    // Measured afterwards: the old picture may be gone, and the new one may be stored already.
    const after = totalBytes();
    if (after > before && after + DISH_ROOM > limit("MAX_PHOTO_BYTES_TOTAL", TOTAL_DEFAULT)) {
      throw new NoRoom(say("This server has no room for more pictures."));
    }
  });
  try {
    save();
    return null;
  } catch (err) {
    if (err instanceof NoRoom) return err.message;
    throw err;
  }
}

export function removePhoto(recipeId: number, owner: number | null): boolean {
  const { changes } = db
    .prepare("DELETE FROM recipe_photo WHERE recipe_id = (SELECT id FROM recipe WHERE id = ? AND user_id IS ?)")
    .run(recipeId, owner);
  return changes > 0;
}
