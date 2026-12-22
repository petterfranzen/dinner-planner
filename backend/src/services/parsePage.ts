import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RecipeImportError, type PageRecipe } from "./recipePage.js";

export type PageAnswer = { recipe: PageRecipe } | { refused: string; status: number };

export interface ParsePageOptions {
  /** The script to run; tests pass one that misbehaves. */
  script?: URL;
  timeoutMs?: number;
  /** How long to wait for other pages before giving up. */
  waitMs?: number;
}

// A 2 MB page takes about a second at worst, starting the process included; the
// rest is room for a busy server.
const PARSE_TIMEOUT_MS = 5_000;

// Long enough for a few of the slowest pages to go first.
const WAIT_MS = 20_000;

// Enough for the worst 2 MB page we could think of, and little enough beside the
// server in a 256 MB container.
const MEMORY_FLAGS = ["--max-old-space-size=64", "--max-semi-space-size=4"];

// A recipe within RECIPE_LIMITS is at most about 300 KB of JSON.
const MAX_ANSWER_BYTES = 1024 * 1024;

const TOO_COMPLEX_MESSAGE =
  "That page is too complicated to import. Try adding the recipe manually instead.";

const BUSY_MESSAGE = "Many recipes are being imported right now. Please try again in a minute.";

// Compiled, this file has a .js script beside it. Under tsx (npm run dev) and
// jest it is the .ts source, which needs tsx to load.
const fromSource = import.meta.url.endsWith(".ts");
const PAGE_SCRIPT = new URL(`./recipePageProcess.${fromSource ? "ts" : "js"}`, import.meta.url);

function runProcess(html: string, { script = PAGE_SCRIPT, timeoutMs = PARSE_TIMEOUT_MS }: ParsePageOptions) {
  return new Promise<PageAnswer>((resolve, reject) => {
    const args = [...MEMORY_FLAGS, ...(fromSource ? ["--import", "tsx"] : []), fileURLToPath(script)];
    const child = execFile(
      process.execPath,
      args,
      // An empty environment: the page's process has no use for our secrets.
      { env: {}, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: MAX_ANSWER_BYTES },
      (err, stdout) => {
        // A signal: out of time (SIGKILL) or out of memory (Node aborts itself).
        if (err?.signal) reject(new RecipeImportError(TOO_COMPLEX_MESSAGE));
        else if (err) reject(new Error(`the page parser failed (${err.code})`));
        else resolve(JSON.parse(stdout) as PageAnswer);
      },
    );
    // Stopped before it had read the whole page; the callback says why.
    child.stdin?.on("error", () => {});
    child.stdin?.end(html);
  });
}

let previous: Promise<unknown> = Promise.resolve();

/**
 * Reads the recipe out of an untrusted page, in a process of its own that is
 * stopped when it takes too long or too much memory. So whatever the page holds,
 * the server keeps answering everyone else. (Not a worker thread: one that runs
 * out of memory inside JSON.parse takes the whole server down with it.) One page
 * at a time, which keeps the memory bounded; later imports wait their turn, but
 * not for ever. Only this step waits: pages are downloaded side by side.
 */
export async function parsePage(html: string, options: ParsePageOptions = {}): Promise<PageRecipe> {
  let gaveUp = false;
  let timer: NodeJS.Timeout | undefined;
  const busy = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      gaveUp = true;
      reject(new RecipeImportError(BUSY_MESSAGE, 503));
    }, options.waitMs ?? WAIT_MS);
  });
  const parsed = previous.then(() => {
    if (gaveUp) return busy;
    clearTimeout(timer);
    return runProcess(html, options);
  });
  previous = parsed.catch(() => undefined);
  const turn = Promise.race([parsed, busy]);
  const answer = await turn;
  if ("refused" in answer) throw new RecipeImportError(answer.refused, answer.status);
  return answer.recipe;
}
