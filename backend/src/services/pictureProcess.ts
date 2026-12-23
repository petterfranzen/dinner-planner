import { execFile } from "node:child_process";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { MAX_STORED_BYTES, PICTURE_SIZES, type Picture } from "./pictureLimits.js";
import { MAX_PICTURE_BYTES } from "./recipeImport.js";
import { RecipeImportError } from "./recipePage.js";
import { createLine, stopFirst } from "./turns.js";

// Every picture is decoded and encoded again, in a short-lived process of its own.
// What is stored is only ever our own encoder's output: no location or camera
// data, and nothing hidden behind the picture. The server never decodes one, and
// never holds an upload: it goes straight through to the process.

/** What pictureProcessMain.ts writes first, on a line of its own. The files follow. */
export type PictureAnswer =
  | { width: number; height: number; smallBytes: number; largeBytes: number }
  | { refused: string; status: number };

export interface PictureOptions {
  /** The script to run; tests pass one that misbehaves. */
  script?: URL;
  timeoutMs?: number;
  waitMs?: number;
}

export const TOO_LARGE_MESSAGE = `That picture is too large (maximum ${MAX_PICTURE_BYTES / 1024 / 1024} MB).`;
const TOO_COMPLEX_MESSAGE = "That picture is too complicated to read. Try another one, or a smaller copy.";
const BUSY_MESSAGE = "Many pictures are being added right now. Please try again in a minute.";
const MAX_PER_OWNER = 3;

const TIMEOUT_MS = 10_000;
const WAIT_MS = 20_000;
// For the picture on an imported page, while the person waits for the recipe.
const IMPORT_WAIT_MS = 5_000;

// One at a time: a phone's picture takes about 100 MB for a second, of the 256 that
// the container has for everything. Should that ever be too much, Linux stops this
// process, not the server.
const inTurn = createLine({
  maxRunning: 1,
  maxPerOwner: MAX_PER_OWNER,
  maxWaiting: 30,
  busy: BUSY_MESSAGE,
  tooMany: `You already have ${MAX_PER_OWNER} pictures under way. Wait for one to finish, then try again.`,
});

// As in importProcess.ts: compiled, it may read nothing but the code. It needs the
// native image library, and native code is not held back by Node's permissions, so
// the process also gets no secrets and accepts only three common formats.
const fromSource = import.meta.url.endsWith(".ts");
const PICTURE_SCRIPT = new URL(`./pictureProcessMain.${fromSource ? "ts" : "js"}`, import.meta.url);
const codeIn = (folder: string) => `--allow-fs-read=${fileURLToPath(new URL(folder, import.meta.url))}`;
const NODE_FLAGS = [
  "--max-old-space-size=48",
  "--max-semi-space-size=4",
  "--no-experimental-sqlite",
  ...(fromSource
    ? ["--import", "tsx"]
    : ["--permission", "--allow-addons", codeIn(".."), codeIn("../../node_modules/")]),
];

const isWebp = (file: Buffer) => file.toString("latin1", 0, 4) === "RIFF" && file.toString("latin1", 8, 12) === "WEBP";

/** Reads the process's answer, trusting it no further than needed. */
function readAnswer(stdout: Buffer): Picture {
  const lineEnd = stdout.indexOf("\n");
  const answer = JSON.parse(stdout.toString("utf8", 0, lineEnd)) as PictureAnswer;
  if ("refused" in answer) throw new RecipeImportError(answer.refused, answer.status);
  const { width, height, smallBytes, largeBytes } = answer;
  const files = stdout.subarray(lineEnd + 1);
  // Copies, so that the row doesn't keep the whole answer in memory.
  const small = Buffer.from(files.subarray(0, smallBytes));
  const large = Buffer.from(files.subarray(smallBytes));
  const sized = [width, height].every((side) => Number.isInteger(side) && side > 0 && side <= PICTURE_SIZES.large);
  if (!sized || large.length !== largeBytes || !isWebp(small) || !isWebp(large)) throw new Error("not two pictures");
  return { width, height, small, large };
}

/** Makes a Picture of what `source` gives: an address to download, or an upload. */
function runProcess(source: string | Readable, { script = PICTURE_SCRIPT, timeoutMs = TIMEOUT_MS }: PictureOptions) {
  return new Promise<Picture>((resolve, reject) => {
    const upload = typeof source === "string" ? null : source;
    if (upload?.destroyed) return reject(new RecipeImportError("The upload was cut off.", 400));
    let refusal: RecipeImportError | null = null;
    const child = execFile(
      process.execPath,
      [...NODE_FLAGS, fileURLToPath(script), ...(typeof source === "string" ? [source] : [])],
      {
        // No secrets. The setting keeps the image library's memory in one piece.
        env: { MALLOC_ARENA_MAX: "2" },
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: MAX_STORED_BYTES + 1024,
        encoding: "buffer",
      },
      (err, stdout) => {
        upload?.off("data", count).off("close", cutOff);
        upload?.unpipe();
        upload?.resume(); // let the rest go by, so that the answer can be sent
        if (refusal) return reject(refusal);
        if (err?.signal || err?.killed) return reject(new RecipeImportError(TOO_COMPLEX_MESSAGE));
        if (err) return reject(new Error(`the picture process failed (${err.code})`));
        try {
          resolve(readAnswer(stdout));
        } catch (problem) {
          reject(problem instanceof RecipeImportError ? problem : new Error("the picture process gave no readable answer"));
        }
      },
    );
    const stop = (why: RecipeImportError) => {
      refusal ??= why;
      child.kill("SIGKILL");
    };
    let size = 0;
    function count(piece: Buffer) {
      size += piece.length;
      if (size > MAX_PICTURE_BYTES) stop(new RecipeImportError(TOO_LARGE_MESSAGE, 413));
    }
    function cutOff() {
      if (!upload!.readableEnded) stop(new RecipeImportError("The upload was cut off.", 400));
    }
    // Without a listener, a process that ends before it has read it all would take the server down.
    child.stdin?.on("error", () => {});
    if (upload) upload.on("data", count).on("close", cutOff).pipe(child.stdin!);
    else child.stdin?.end();
    stopFirst(child.pid);
  });
}

/** Reads the picture a person sends, for `owner` (null: the household). */
export const pictureFromUpload = (upload: Readable, owner: number | null, options: PictureOptions = {}) =>
  inTurn(owner, options.waitMs ?? WAIT_MS, () => runProcess(upload, options));

/** Fetches and reads the picture at `url`, which a recipe page named. */
export const pictureFromPage = (url: string, owner: number | null, options: PictureOptions = {}) =>
  inTurn(owner, options.waitMs ?? IMPORT_WAIT_MS, () => runProcess(url, options));
