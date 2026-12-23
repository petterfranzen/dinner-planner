import { text } from "node:stream/consumers";
import { downloadRecipe, RecipeImportError } from "./recipeImport.js";
import { parsePastedRecipe } from "./recipeText.js";
import type { ImportAnswer } from "./importProcess.js";

// The process importProcess.ts starts: a URL as its argument, or without one what a
// person pasted on stdin; and on stdout a newline once the page or the paste is here,
// then one JSON answer. Any other error is a bug,
// and ends the process with a non-zero code.
async function answer(url: string | undefined): Promise<ImportAnswer> {
  const onInput = () => void process.stdout.write("\n");
  try {
    if (url !== undefined) return { recipe: await downloadRecipe(url, {}, onInput) };
    const pasted = await text(process.stdin);
    onInput();
    return { recipe: parsePastedRecipe(pasted) };
  } catch (err) {
    if (err instanceof RecipeImportError) return { refused: err.message, status: err.status };
    throw err;
  }
}

// Exits without waiting for connections a server keeps open.
process.stdout.write(JSON.stringify(await answer(process.argv[2])), () => process.exit());
