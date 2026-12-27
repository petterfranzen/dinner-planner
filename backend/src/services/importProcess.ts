import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { duringPhase } from "../phase.js";
import { MAX_PICTURE_BYTES } from "./pictureLimits.js";
import { assertSupportedUrl } from "./recipeImport.js";
import { PASTE_INSTEAD, RecipeImportError, type PageRecipe } from "./recipePage.js";
import type { RecipeDraft } from "./recipeText.js";
import { createLine, stopFirst } from "./turns.js";
import { say } from "../messages.js";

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

/** With the page's picture as it was there, not yet read by anything: only for pictureProcess.ts. */
export type ImportedPage = ImportedRecipe & { picture: Buffer | null };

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

/** Imports one user's household may have under way at once. */
const MAX_PER_OWNER = 2;

// In line, an import is only its URL and an open request.
const MAX_WAITING = 100;
const WAIT_MS = 30_000;

// For all of one import. Apple News short links and a slow origin fit well inside
// it, and reading a 2 MB page takes about a second at worst.
const TIMEOUT_MS = 15_000;

// A recipe within RECIPE_LIMITS is at most about 300 KB of JSON.
const MAX_ANSWER_BYTES = 1024 * 1024;

const TOO_SLOW_MESSAGE = `${say("That page took too long to respond. Try again later. Or:")} ${PASTE_INSTEAD}`;
const TOO_COMPLEX_MESSAGE =
  say("That page is too complicated to import. Try adding the recipe manually instead.");
const BUSY_MESSAGE = say("Many recipes are being imported right now. Please try again in a minute.");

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

const NEWLINE = 10;

/** The JSON line and what follows it. `rest` is null while the line has no end: some of it may be missing. */
function splitAnswer(stdout: Buffer) {
  const start = stdout[0] === NEWLINE ? 1 : 0;
  const end = stdout.indexOf(NEWLINE, start);
  const line = stdout.subarray(start, end === -1 ? undefined : end);
  return { json: line.toString("utf8"), rest: end === -1 ? null : stdout.subarray(end + 1) };
}

/** Reads a recipe from the page at `url`, or from what a person `pasted`. */
function runProcess<T extends PageRecipe | RecipeDraft>(
  input: { url: string; picture?: boolean } | { pasted: string },
  { script = IMPORT_SCRIPT, timeoutMs = TIMEOUT_MS }: ImportOptions,
) {
  const withPicture = "url" in input && input.picture === true;
  return new Promise<{ recipe: T; picture: Buffer | null }>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [...NODE_FLAGS, fileURLToPath(script), ...("url" in input ? [input.url] : []), ...(withPicture ? ["picture"] : [])],
      // An empty environment: the process has no use for our secrets.
      { env: {}, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: MAX_ANSWER_BYTES + (withPicture ? MAX_PICTURE_BYTES : 0), encoding: "buffer" },
      (err, stdout) => {
        // Stopped while it fetched the picture: the recipe is here, whole.
        const onlyPictureMissing = withPicture && err?.signal && splitAnswer(stdout).rest;
        // Stopped: out of time, or out of memory (Node aborts itself).
        if (onlyPictureMissing) {
          finish(false);
        } else if (err?.killed && stdout.length === 0) {
          reject(new RecipeImportError(TOO_SLOW_MESSAGE)); // still downloading
        } else if (err?.signal) {
          reject(new RecipeImportError(TOO_COMPLEX_MESSAGE));
        } else if (err) {
          reject(new Error(`the import process failed (${err.code})`));
        } else {
          finish(withPicture);
        }
        function finish(pictureToo: boolean) {
          // Thrown here, an error would take the server down: this is a callback.
          try {
            const { json, rest } = splitAnswer(stdout);
            const answer = JSON.parse(json) as ImportAnswer;
            if ("recipe" in answer) resolve({ recipe: answer.recipe as T, picture: pictureToo && rest?.length ? rest : null });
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
    stopFirst(child.pid);
  });
}

const inTurn = createLine({
  maxRunning: MAX_RUNNING,
  maxPerOwner: MAX_PER_OWNER,
  maxWaiting: MAX_WAITING,
  busy: BUSY_MESSAGE,
  tooMany: say("You already have {max} imports under way. Wait for one to finish, then try again.", { max: MAX_PER_OWNER }),
});

/** Imports the recipe at `rawUrl` for `owner` (null: the household), and with `picture` the page's picture of it. */
export async function importRecipeFromUrl(
  rawUrl: string,
  owner: number | null,
  { picture: wanted = false, ...options }: ImportOptions & { picture?: boolean } = {},
): Promise<ImportedPage> {
  const url = assertSupportedUrl(rawUrl);
  const { recipe, picture } = await inTurn(owner, options.waitMs ?? WAIT_MS, () =>
    duringPhase(`importing a recipe from ${url.hostname}`, () => runProcess<PageRecipe>({ url: url.href, picture: wanted }, options)),
  );
  // The URL as pasted, not as the URL class rewrites it.
  return { ...recipe, picture, sourceUrl: rawUrl, sourceSite: url.hostname.replace(/^www\./, "") };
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
  const { recipe } = await inTurn(owner, options.waitMs ?? PASTE_WAIT_MS, () =>
    duringPhase("reading a pasted recipe", () =>
      runProcess<RecipeDraft>({ pasted }, { timeoutMs: PASTE_TIMEOUT_MS, ...options }),
    ),
  );
  return recipe;
}
