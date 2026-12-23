import { execFile } from "node:child_process";
import { writeFile } from "node:fs";
import { fileURLToPath } from "node:url";
import { duringPhase } from "../phase.js";
import { assertSupportedUrl } from "./recipeImport.js";
import { PASTE_INSTEAD, RecipeImportError, type PageRecipe } from "./recipePage.js";
import type { RecipeDraft } from "./recipeText.js";

// Each import, from the name lookup to the recipe, runs in a short-lived process
// of its own. The server only starts it, takes a small answer and stops it at a
// time limit, so whatever a page or its server does, everyone else is answered,
// and nothing is left behind. (Not a worker thread: one that runs out of memory
// inside JSON.parse takes the whole server down with it.)

export type ImportAnswer = { recipe: PageRecipe | RecipeDraft } | { refused: string; status: number };

export interface ImportedRecipe extends PageRecipe {
  sourceUrl: string;
  sourceSite: string;
}

export interface ImportOptions {
  /** The script to run; tests pass one that misbehaves. */
  script?: URL;
  timeoutMs?: number;
  /** How long to wait for other imports before giving up. */
  waitMs?: number;
}

// Imports running at once. An ordinary 2 MB page takes 25 MB of the container's 256,
// the worst we could think of about 100. Should that ever be too much, Linux stops an
// import, not the server (see oom_score_adj below).
const MAX_RUNNING = 2;

/** Imports one user, or the household, may have under way at once. */
const MAX_PER_OWNER = 2;

// In line, an import is only its URL and an open request.
const MAX_WAITING = 100;
const WAIT_MS = 30_000;

// For all of one import. Apple News short links and a slow origin fit well inside
// it, and reading a 2 MB page takes about a second at worst.
const TIMEOUT_MS = 15_000;

// A recipe within RECIPE_LIMITS is at most about 300 KB of JSON.
const MAX_ANSWER_BYTES = 1024 * 1024;

const TOO_SLOW_MESSAGE = `That page took too long to respond. Try again later. Or: ${PASTE_INSTEAD}`;
const TOO_COMPLEX_MESSAGE =
  "That page is too complicated to import. Try adding the recipe manually instead.";
const BUSY_MESSAGE = "Many recipes are being imported right now. Please try again in a minute.";

// Compiled, this file has a .js script beside it, which may read nothing but the
// code: not the database, nor the server's secrets in /proc. Under tsx (npm run
// dev) and jest it is the .ts source, which needs tsx to load, and that needs more.
const fromSource = import.meta.url.endsWith(".ts");
const IMPORT_SCRIPT = new URL(`./importProcessMain.${fromSource ? "ts" : "js"}`, import.meta.url);
const NODE_FLAGS = [
  "--max-old-space-size=48",
  "--max-semi-space-size=4",
  // Node's own SQLite ignores the file permissions below.
  "--no-experimental-sqlite",
  ...(fromSource
    ? ["--import", "tsx"]
    : ["--permission", `--allow-fs-read=${fileURLToPath(new URL("..", import.meta.url))}`]),
];

/** Reads a recipe from the page at `url`, or from what a person `pasted`. */
function runProcess<T extends PageRecipe | RecipeDraft>(
  input: { url: string } | { pasted: string },
  { script = IMPORT_SCRIPT, timeoutMs = TIMEOUT_MS }: ImportOptions,
) {
  return new Promise<T>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [...NODE_FLAGS, fileURLToPath(script), ...("url" in input ? [input.url] : [])],
      // An empty environment: the process has no use for our secrets.
      { env: {}, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: MAX_ANSWER_BYTES },
      (err, stdout) => {
        // Stopped: out of time, or out of memory (Node aborts itself).
        if (err?.killed && stdout === "") {
          reject(new RecipeImportError(TOO_SLOW_MESSAGE)); // still downloading
        } else if (err?.signal) {
          reject(new RecipeImportError(TOO_COMPLEX_MESSAGE));
        } else if (err) {
          reject(new Error(`the import process failed (${err.code})`));
        } else {
          // Thrown here, an error would take the server down: this is a callback.
          try {
            const answer = JSON.parse(stdout) as ImportAnswer;
            if ("recipe" in answer) resolve(answer.recipe as T);
            else reject(new RecipeImportError(answer.refused, answer.status));
          } catch {
            reject(new Error("the import process gave no readable answer"));
          }
        }
      },
    );
    // Without a listener, a process that ends before it has read it all would take the server down.
    child.stdin?.on("error", () => {});
    child.stdin?.end("pasted" in input ? input.pasted : "");
    // Makes this process the one Linux stops when the container is out of memory.
    writeFile(`/proc/${child.pid}/oom_score_adj`, "1000", () => {});
  });
}

/** An import that waits (`start` begins it) or runs, in order of arrival. */
interface Import {
  owner: number | null;
  running: boolean;
  start: () => void;
}
const imports: Import[] = [];

/** One owner's imports run one at a time, so a slow one doesn't take every place. */
function startNext(): void {
  const running = imports.filter((entry) => entry.running);
  if (running.length >= MAX_RUNNING) return;
  const next = imports.find((entry) => !entry.running && !running.some(({ owner }) => owner === entry.owner));
  if (!next) return;
  next.running = true;
  next.start();
}

/** Runs `work` when there is a place for it, or refuses. */
async function inTurn<T>(owner: number | null, waitMs: number, work: () => Promise<T>): Promise<T> {
  if (imports.filter((entry) => entry.owner === owner).length >= MAX_PER_OWNER) {
    throw new RecipeImportError(
      `You already have ${MAX_PER_OWNER} imports under way. Wait for one to finish, then try again.`,
      429,
    );
  }
  if (imports.length >= MAX_RUNNING + MAX_WAITING) throw new RecipeImportError(BUSY_MESSAGE, 503);
  const entry: Import = { owner, running: false, start: () => {} };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RecipeImportError(BUSY_MESSAGE, 503)), waitMs);
      entry.start = () => {
        clearTimeout(timer);
        resolve();
      };
      imports.push(entry);
      startNext();
    });
    return await work();
  } finally {
    imports.splice(imports.indexOf(entry), 1);
    startNext();
  }
}

/** Imports the recipe at `rawUrl` for `owner` (null: the household). */
export async function importRecipeFromUrl(
  rawUrl: string,
  owner: number | null,
  options: ImportOptions = {},
): Promise<ImportedRecipe> {
  const url = assertSupportedUrl(rawUrl);
  const recipe = await inTurn(owner, options.waitMs ?? WAIT_MS, () =>
    duringPhase(`importing a recipe from ${url.hostname}`, () => runProcess<PageRecipe>({ url: url.href }, options)),
  );
  // The URL as pasted, not as the URL class rewrites it.
  return { ...recipe, sourceUrl: rawUrl, sourceSite: url.hostname.replace(/^www\./, "") };
}

// Less than an import from a link: nothing is downloaded, and a large request is cut
// off after ten seconds in all (see memoryBudget.ts).
const PASTE_WAIT_MS = 5_000;
const PASTE_TIMEOUT_MS = 4_000;

/** Reads what a person copied from a page, for `owner` to check. Saves nothing. */
export async function readPastedRecipe(
  pasted: string,
  owner: number | null,
  options: ImportOptions = {},
): Promise<RecipeDraft> {
  return inTurn(owner, options.waitMs ?? PASTE_WAIT_MS, () =>
    duringPhase("reading a pasted recipe", () =>
      runProcess<RecipeDraft>({ pasted }, { timeoutMs: PASTE_TIMEOUT_MS, ...options }),
    ),
  );
}
