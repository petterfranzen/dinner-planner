import { text } from "node:stream/consumers";
import { parseRecipePage, RecipeImportError } from "./recipePage.js";
import type { PageAnswer } from "./parsePage.js";

// The process parsePage.ts starts: a page on stdin, one JSON answer on stdout.
// Any other error is a bug, and ends the process with a non-zero code.
function answer(html: string): PageAnswer {
  try {
    return { recipe: parseRecipePage(html) };
  } catch (err) {
    if (err instanceof RecipeImportError) return { refused: err.message, status: err.status };
    throw err;
  }
}

process.stdout.write(JSON.stringify(answer(await text(process.stdin))));
