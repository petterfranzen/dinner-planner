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

/** The part of a photo to show round: the centre as parts of the width and height, the radius as a part of the shorter side. */
export interface Crop {
  x: number;
  y: number;
  radius: number;
}

/** Reads one from outside. Undefined if it isn't one. */
export function readCrop(value: unknown): Crop | undefined {
  const { x, y, radius } = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof Crop, unknown>>;
  const within = (part: unknown, most: number): part is number => typeof part === "number" && part >= 0 && part <= most;
  return within(x, 1) && within(y, 1) && within(radius, 0.5) && radius > 0 ? { x, y, radius } : undefined;
}

/** The side of the painted picture of a dish (see pictureDish.ts), and the most bytes it may take. */
export const DISH_SIZE = 560;
export const MAX_DISH_BYTES = 150 * 1024;
/** Which look they are painted in. Those with another number are painted again. */
export const DISH_STYLE = 2;
