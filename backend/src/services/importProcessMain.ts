import { text } from "node:stream/consumers";
import { downloadPicture, downloadRecipePage, RecipeImportError } from "./recipeImport.js";
import { parsePastedRecipe } from "./recipeText.js";
import type { ImportAnswer } from "./importProcess.js";

// The process importProcess.ts starts: a URL as its argument, or without one what a
// person pasted on stdin; and on stdout a newline once the page or the paste is here,
// then one JSON answer on a line of its own. With "picture" as a second argument the
// page's picture follows, as it was there, if it can be had. Any other error is a bug,
// and ends the process with a non-zero code.

/** For the picture alone. The recipe is out by then, so running over costs only the picture. */
const PICTURE_MS = 6_000;

const [, , url, wanted] = process.argv;
const write = (data: string | Buffer) => new Promise<void>((done) => process.stdout.write(data, () => done()));
const onInput = () => void write("\n");
let pictures: string[] = [];

async function answer(): Promise<ImportAnswer> {
  try {
    if (url !== undefined) {
      const page = await downloadRecipePage(url, {}, onInput);
      if (wanted === "picture") pictures = page.pictures;
      return { recipe: page.recipe };
    }
    const pasted = await text(process.stdin);
    onInput();
    return { recipe: parsePastedRecipe(pasted) };
  } catch (err) {
    if (err instanceof RecipeImportError) return { refused: err.message, status: err.status };
    throw err;
  }
}

await write(`${JSON.stringify(await answer())}\n`);
if (pictures.length > 0) {
  const outOfTime = new Promise<null>((resolve) => setTimeout(resolve, PICTURE_MS, null));
  const picture = await Promise.race([downloadPicture(pictures), outOfTime]);
  if (picture) await write(picture);
}
// Exits without waiting for connections a server keeps open.
process.exit();
