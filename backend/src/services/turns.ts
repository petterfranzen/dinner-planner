import { writeFile } from "node:fs";
import { RecipeImportError } from "./recipePage.js";

/** Makes a process the one Linux stops when the container is out of memory. */
export function stopFirst(pid: number | undefined): void {
  writeFile(`/proc/${pid}/oom_score_adj`, "1000", () => {});
}

/** Something that waits (`start` begins it) or runs, in order of arrival. */
interface Entry {
  owner: number | null;
  running: boolean;
  start: () => void;
}

export interface LineOptions {
  /** How many run at once. */
  maxRunning: number;
  /** How many one user's household may have in line, the running ones included. */
  maxPerOwner: number;
  maxWaiting: number;
  /** Said to one that finds the line full, or waits too long. */
  busy: string;
  /** Said to an owner with too many. */
  tooMany: string;
}

/**
 * A line for heavy work, all of it done in processes of their own. One owner's
 * run one at a time, so a slow one doesn't take every place.
 */
export function createLine({ maxRunning, maxPerOwner, maxWaiting, busy, tooMany }: LineOptions) {
  const line: Entry[] = [];

  function startNext(): void {
    const running = line.filter((entry) => entry.running);
    if (running.length >= maxRunning) return;
    const next = line.find((entry) => !entry.running && !running.some(({ owner }) => owner === entry.owner));
    if (!next) return;
    next.running = true;
    next.start();
  }

  return async function inTurn<T>(owner: number | null, waitMs: number, work: () => Promise<T>): Promise<T> {
    if (line.filter((entry) => entry.owner === owner).length >= maxPerOwner) throw new RecipeImportError(tooMany, 429);
    if (line.length >= maxRunning + maxWaiting) throw new RecipeImportError(busy, 503);
    const entry: Entry = { owner, running: false, start: () => {} };
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new RecipeImportError(busy, 503)), waitMs);
        entry.start = () => {
          clearTimeout(timer);
          resolve();
        };
        line.push(entry);
        startNext();
      });
      return await work();
    } finally {
      line.splice(line.indexOf(entry), 1);
      startNext();
    }
  };
}
