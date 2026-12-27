import { say, type Message } from "../messages.js";

/**
 * The rules every piece of text a client can store goes through, and the SQL
 * that reads such text back safely.
 *
 * Writing: textError refuses text that is too long or holds a NUL character.
 * SQLite's text functions (LENGTH, SUBSTR) stop at the first NUL, so a value
 * with one looks shorter than it is.
 *
 * Reading: rows stored before a limit existed can be any size. A query that
 * loads many rows at once selects their text through shortened(), so its memory
 * use is bounded whatever is in the table. Nothing stored is changed.
 */

/** Why this text can't be stored ("<label> is too long ..."), or null if it can. */
export function textError(label: Message, value: string | null, max: number): string | null {
  if (value === null) return null;
  if (value.length > max) {
    return say(label.endsWith("s") ? "{label} are too long (maximum {max} characters)." : "{label} is too long (maximum {max} characters).", { label, max });
  }
  if (value.includes("\0")) return say("{label}: remove the invalid character (NUL).", { label });
  return null;
}

/** Most bytes a text of `max` JavaScript characters takes in SQLite (UTF-8). */
export const maxBytes = (max: number) => max * 3;

/** SQL for the bytes a text column takes in a response, once shortened to `max`. */
export const sentBytes = (column: string, max: number) => `MIN(COALESCE(OCTET_LENGTH(${column}), 0), ${maxBytes(max)})`;

/** Bytes one row of a response takes besides its text: field names, numbers. */
export const ROW_BYTES = 150;

/**
 * SQL for a text column cut to `max` characters, the last of them an ellipsis.
 * Text that textError accepts always comes back whole. OCTET_LENGTH counts the
 * bytes past a NUL, and doesn't have to load the value to do it.
 */
export function shortened(column: string, max: number): string {
  return `CASE WHEN OCTET_LENGTH(${column}) > ${maxBytes(max)} OR LENGTH(${column}) > ${max}
               THEN SUBSTR(${column}, 1, ${max - 1}) || '…' ELSE ${column} END`;
}
