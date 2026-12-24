// Loaded by the picture process too: no database import, nothing that starts a process.

/** A picture ready to store: two WebP files, and the size of the large one. */
export interface Picture {
  width: number;
  height: number;
  small: Buffer;
  large: Buffer;
}

/** Largest picture a person may send. */
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;

/** The longest side of each of the two files. */
export const PICTURE_SIZES = { small: 480, large: 1600 };

/** Most bytes the two files may take together. Real ones are about a quarter of it. */
export const MAX_STORED_BYTES = 1024 * 1024;
