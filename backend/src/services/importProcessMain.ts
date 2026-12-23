import { downloadRecipe, RecipeImportError } from "./recipeImport.js";
import type { ImportAnswer } from "./importProcess.js";

// The process importProcess.ts starts: a URL as its argument, and on stdout a
// newline once the page is here, then one JSON answer. Any other error is a bug,
// and ends the process with a non-zero code.
async function answer(url: string): Promise<ImportAnswer> {
  try {
    return { recipe: await downloadRecipe(url, {}, () => process.stdout.write("\n")) };
  } catch (err) {
    if (err instanceof RecipeImportError) return { refused: err.message, status: err.status };
    throw err;
  }
}

// Exits without waiting for connections a server keeps open.
process.stdout.write(JSON.stringify(await answer(process.argv[2])), () => process.exit());
