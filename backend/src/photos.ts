import crypto from "node:crypto";
import { db } from "./db.js";
import type { Picture } from "./services/pictureLimits.js";

/** Bytes of pictures one user's household may keep: room for about 200. */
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
  width: number;
  height: number;
  /** Where it came from, for one that isn't a member's own. Nothing sets it yet. */
  credit: null;
}

export interface PhotoRow {
  photo_hash: string | null;
  photo_width: number;
  photo_height: number;
}

/** For a query on `recipe r`. */
export const PHOTO_COLUMNS = "p.hash AS photo_hash, p.width AS photo_width, p.height AS photo_height";
export const PHOTO_JOIN = "LEFT JOIN recipe_photo rp ON rp.recipe_id = r.id LEFT JOIN photo p ON p.id = rp.photo_id";
/** Bytes a recipe's photo adds to a response. */
export const PHOTO_BYTES = 200;

/** Takes the columns above out of a row and puts the photo, or null, in their place. */
export function withPhoto<T extends PhotoRow & { id: number }>(row: T): Omit<T, keyof PhotoRow> & { photo: Photo | null } {
  const { photo_hash: hash, photo_width: width, photo_height: height, ...rest } = row;
  const base = `/api/recipes/${row.id}/photo/${hash}`;
  return { ...rest, photo: hash === null ? null : { small: `${base}/small`, large: `${base}/large`, width, height, credit: null } };
}

export function photoOf(recipeId: number): Photo | null {
  const row = db
    .prepare(`SELECT r.id, ${PHOTO_COLUMNS} FROM recipe r ${PHOTO_JOIN} WHERE r.id = ?`)
    .get(recipeId) as (PhotoRow & { id: number }) | undefined;
  return row ? withPhoto(row).photo : null;
}

/** The file at a photo's address, or undefined unless it is this owner's recipe's. */
export function photoFile(recipeId: number, owner: number | null, hash: string, size: "small" | "large"): Buffer | undefined {
  return db
    .prepare(
      `SELECT p.${size} FROM recipe r JOIN recipe_photo rp ON rp.recipe_id = r.id JOIN photo p ON p.id = rp.photo_id
       WHERE r.id = ? AND r.user_id IS ? AND p.hash = ?`,
    )
    .pluck()
    .get(recipeId, owner, hash) as Buffer | undefined;
}

class NoRoom extends Error {}

const totalBytes = () => db.prepare("SELECT COALESCE(SUM(bytes), 0) FROM photo").pluck().get() as number;

/** Why the household has no room for this picture on this recipe, or null when it has. */
function householdRoomError(recipeId: number, owner: number | null, bytes: number): string | null {
  if (owner === null) return null; // no cap, as for recipes (see owner.ts)
  const theirs = db
    .prepare(
      `SELECT COALESCE(SUM(p.bytes), 0) FROM recipe r JOIN recipe_photo rp ON rp.recipe_id = r.id
       JOIN photo p ON p.id = rp.photo_id WHERE r.user_id = ? AND r.id <> ?`,
    )
    .pluck()
    .get(owner, recipeId) as number;
  return theirs + bytes > limit("MAX_PHOTO_BYTES_PER_HOUSEHOLD", HOUSEHOLD_DEFAULT)
    ? "Your picture storage is full. Remove some pictures to add more."
    : null;
}

/** Gives a recipe this picture, in place of any it had. Returns why not, or null once it is stored. */
export function savePhoto(recipeId: number, owner: number | null, picture: Picture): string | null {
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
    db.prepare("INSERT INTO recipe_photo (recipe_id, photo_id) SELECT ?, id FROM photo WHERE hash = ?").run(recipeId, hash);
    // Measured afterwards: the old picture may be gone, and the new one may be stored already.
    const after = totalBytes();
    if (after > before && after > limit("MAX_PHOTO_BYTES_TOTAL", TOTAL_DEFAULT)) {
      throw new NoRoom("This server has no room for more pictures.");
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
