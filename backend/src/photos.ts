import crypto from "node:crypto";
import { db } from "./db.js";
import type { Picture } from "./services/pictureLimits.js";

/** Bytes of pictures one user's household may keep: room for about 200. */
const HOUSEHOLD_DEFAULT = 50 * 1024 * 1024;

// The server's disk is shared, and the nightly backup keeps 14 copies of the
// database, pictures included.
const TOTAL_DEFAULT = 500 * 1024 * 1024;

function limit(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

export interface Photo {
  small: string;
  large: string;
  width: number;
  height: number;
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
  return { ...rest, photo: hash === null ? null : { small: `${base}/small`, large: `${base}/large`, width, height } };
}

export function photoOf(recipeId: number): (Photo & { fromPage: boolean }) | null {
  const row = db
    .prepare(`SELECT r.id, rp.source_url AS source, ${PHOTO_COLUMNS} FROM recipe r ${PHOTO_JOIN} WHERE r.id = ?`)
    .get(recipeId) as (PhotoRow & { id: number; source: string | null }) | undefined;
  const photo = row && withPhoto(row).photo;
  return photo ? { ...photo, fromPage: row.source !== null } : null;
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

/** Why there is no room for this picture on this recipe, or null when there is. */
function roomError(recipeId: number, owner: number | null, bytes: number): string | null {
  const total = db.prepare("SELECT COALESCE(SUM(bytes), 0) FROM photo").pluck().get() as number;
  if (total + bytes > limit("MAX_PHOTO_BYTES_TOTAL", TOTAL_DEFAULT)) {
    return "This server has no room for more pictures.";
  }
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

/**
 * Gives a recipe this picture, in place of any it had. `sourceUrl` is where a
 * page's own picture was fetched. Returns why not, or null once it is stored.
 */
export function savePhoto(
  recipeId: number,
  owner: number | null,
  picture: Picture,
  sourceUrl: string | null = null,
): string | null {
  const { width, height, small, large } = picture;
  return db.transaction(() => {
    const error = roomError(recipeId, owner, small.length + large.length);
    if (error) return error;
    const hash = crypto.createHash("sha256").update(large).digest("base64url").slice(0, 22);
    db.prepare("DELETE FROM recipe_photo WHERE recipe_id = ?").run(recipeId);
    db.prepare(
      `INSERT INTO photo (hash, width, height, bytes, small, large) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (hash) DO NOTHING`,
    ).run(hash, width, height, small.length + large.length, small, large);
    db.prepare(
      "INSERT INTO recipe_photo (recipe_id, photo_id, source_url) SELECT ?, id, ? FROM photo WHERE hash = ?",
    ).run(recipeId, sourceUrl, hash);
    return null;
  })();
}

export function removePhoto(recipeId: number, owner: number | null): boolean {
  const { changes } = db
    .prepare("DELETE FROM recipe_photo WHERE recipe_id = (SELECT id FROM recipe WHERE id = ? AND user_id IS ?)")
    .run(recipeId, owner);
  return changes > 0;
}
