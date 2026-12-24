import { buffer } from "node:stream/consumers";
import type { PictureAnswer } from "./pictureProcess.js";
import { convertPicture } from "./pictureConvert.js";
import { RecipeImportError } from "./recipePage.js";

// The process pictureProcess.ts starts: the picture on stdin, and on stdout one line
// of JSON, then the two files. Any other error is a bug, and ends the process with a
// non-zero code.
async function answer(): Promise<Buffer[]> {
  const line = (value: PictureAnswer) => Buffer.from(`${JSON.stringify(value)}\n`);
  try {
    const { width, height, small, large } = await convertPicture(await buffer(process.stdin));
    return [line({ width, height, smallBytes: small.length, largeBytes: large.length }), small, large];
  } catch (err) {
    if (err instanceof RecipeImportError) return [line({ refused: err.message, status: err.status })];
    throw err;
  }
}

process.stdout.write(Buffer.concat(await answer()));
