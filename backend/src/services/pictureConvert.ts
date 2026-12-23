import sharp from "sharp";
import { MAX_STORED_BYTES, PICTURE_SIZES, type Picture } from "./pictureLimits.js";
import { RecipeImportError } from "./recipePage.js";

// Loaded only by the picture process: the server itself must never decode a picture.

// The library reads dozens of formats, some of which (SVG) can refer to other
// files. Everything is off but the three we take.
sharp.block({ operation: ["VipsForeignLoad"] });
sharp.unblock({ operation: ["VipsForeignLoadJpeg", "VipsForeignLoadPng", "VipsForeignLoadWebp"] });
sharp.cache(false);
sharp.concurrency(1);

/** A phone's largest ordinary picture is 24 million pixels. */
const MAX_PIXELS = 25_000_000;
/** One that must be held whole while it is decoded, instead of a few lines at a time. */
const MAX_PIXELS_HELD = 12_000_000;

/** Tells the format by its first bytes, whatever the sender calls it. */
function assertReadable(input: Buffer): void {
  const start = input.toString("latin1", 0, 12);
  if (start.startsWith("\xff\xd8\xff") || start.startsWith("\x89PNG\r\n\x1a\n")) return;
  if (start.startsWith("RIFF") && start.endsWith("WEBP")) return;
  const why = start.slice(4, 8) === "ftyp" ? "HEIC and AVIF pictures can't be read here yet. " : "";
  throw new RecipeImportError(`${why}Use a JPEG, PNG or WebP picture.`, 415);
}

export async function convertPicture(input: Buffer): Promise<Picture> {
  assertReadable(input);
  try {
    const open = () => sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "error" });
    const { width: w, height: h, isProgressive } = await open().metadata();
    if (w * h > (isProgressive ? MAX_PIXELS_HELD : MAX_PIXELS)) {
      throw new RecipeImportError("That picture has too many pixels. Try a smaller copy.");
    }
    const fit = (side: number) => ({ width: side, height: side, fit: "inside", withoutEnlargement: true }) as const;
    // Metadata is left out unless asked for; turned upright first, as that is in it too.
    const { data: pixels, info } = await open()
      .autoOrient()
      .resize(fit(PICTURE_SIZES.large))
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const raw = { width: info.width, height: info.height, channels: info.channels };
    const small = await sharp(pixels, { raw }).resize(fit(PICTURE_SIZES.small)).webp({ quality: 72 }).toBuffer();
    for (const quality of [78, 50, 20]) {
      const large = await sharp(pixels, { raw }).webp({ quality }).toBuffer();
      if (small.length + large.length <= MAX_STORED_BYTES) {
        return { width: info.width, height: info.height, small, large };
      }
    }
  } catch (err) {
    if (err instanceof RecipeImportError) throw err;
    throw new RecipeImportError("That picture can't be read. It may be damaged.");
  }
  throw new RecipeImportError("That picture is too detailed to store. Try a smaller copy.");
}
