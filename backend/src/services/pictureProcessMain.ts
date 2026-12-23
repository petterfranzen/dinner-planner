import { buffer } from "node:stream/consumers";
import type { PictureAnswer } from "./pictureProcess.js";
import { downloadPicture, RecipeImportError } from "./recipeImport.js";
import { convertPicture } from "./pictureConvert.js";

// The process pictureProcess.ts starts: an address as its argument, or without one
// the picture on stdin; and on stdout one line of JSON, then the two files. Any
// other error is a bug, and ends the process with a non-zero code.
async function answer(url: string | undefined): Promise<Buffer[]> {
  const line = (value: PictureAnswer) => Buffer.from(`${JSON.stringify(value)}\n`);
  try {
    const input = url === undefined ? await buffer(process.stdin) : await downloadPicture(url);
    const { width, height, small, large } = await convertPicture(input);
    return [line({ width, height, smallBytes: small.length, largeBytes: large.length }), small, large];
  } catch (err) {
    if (err instanceof RecipeImportError) return [line({ refused: err.message, status: err.status })];
    if (url !== undefined) return [line({ refused: "The picture could not be fetched.", status: 422 })];
    throw err;
  }
}

// Exits without waiting for connections a server keeps open.
process.stdout.write(Buffer.concat(await answer(process.argv[2])), () => process.exit());
