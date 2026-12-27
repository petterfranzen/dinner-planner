import type { NextFunction, Request, RequestHandler, Response } from "express";
import { say } from "../messages.js";

// A request body and a response stay in memory until they are read or sent. One
// user's share is capped (see inFlightLimit.ts), but many users together could
// still fill the container, so everything large shares one budget.

export interface MemoryBudgetOptions {
  /** Bytes all large requests and responses together may take. */
  total?: number;
  /** Up to this many bytes, a request never waits and isn't counted. */
  light?: number;
  /** How long a large request may wait for room. */
  waitMs?: number;
  /** How long a large body or response may take to come in or go out. */
  transferMs?: number;
}

const BUSY = { error: say("The server is busy right now. Please try again in a moment.") };

/** The body limit (see bodyLimit.ts): what a body of unknown size counts as. */
const UNKNOWN_BODY = 512 * 1024;

interface Waiting {
  bytes: number;
  start: () => void;
}

export interface MemoryBudget {
  /** For every request: counts its body, and the response it really gets. */
  track: RequestHandler;
  /** For a route whose response can be large: waits for room before it is built. */
  reserve: (estimate: (req: Request) => number) => RequestHandler;
}

/**
 * 24 MB is about fifteen of the largest responses. A family's own are well below
 * the light limit (a full week's shopping list is about 30 KB), so they pass at
 * once. nginx reads a response at full speed whatever the visitor's connection
 * is like, so ten seconds only ever cuts off someone holding it open.
 */
export function createMemoryBudget({
  total = 24 * 1024 * 1024,
  light = 64 * 1024,
  waitMs = 5_000,
  transferMs = 10_000,
}: MemoryBudgetOptions = {}): MemoryBudget {
  let used = 0;
  let scheduled = false;
  let pauseUntil = 0;
  const waiting: Waiting[] = [];
  const held = new WeakMap<Response, { bytes: number; timer?: NodeJS.Timeout }>();

  /** Sets what this response holds, until it is sent or the connection closes. */
  function hold(res: Response, bytes: number): void {
    if (res.closed) return; // the client left before the answer was ready
    let mine = held.get(res);
    if (!mine) {
      mine = { bytes: 0 };
      held.set(res, mine);
      res.once("close", () => {
        clearTimeout(mine!.timer);
        used -= mine!.bytes;
        mine!.bytes = 0;
        startNext();
      });
    }
    used += bytes - mine.bytes;
    mine.bytes = bytes;
    clearTimeout(mine.timer);
    mine.timer = setTimeout(() => res.destroy(), transferMs);
    startNext();
  }

  /**
   * Starts the smallest waiting request if it fits: an ordinary user's goes
   * before the huge ones. Building a large response holds up everything else, so
   * the server then spends as long again on the rest. One turn of the event loop
   * isn't enough: Node may accept only one new connection per turn.
   */
  function startNext(): void {
    if (scheduled || waiting.length === 0) return;
    scheduled = true;
    setTimeout(() => {
      const next = waiting.reduce<Waiting | null>((a, b) => (a && a.bytes <= b.bytes ? a : b), null);
      // Something larger than the whole budget (an old recipe) goes alone.
      const fits = next && (used === 0 || used + next.bytes <= total);
      if (fits) {
        const began = performance.now();
        next.start();
        const now = performance.now();
        pauseUntil = now + (now - began);
      }
      scheduled = false;
      if (fits) startNext();
    }, Math.max(0, pauseUntil - performance.now()));
  }

  function admit(res: Response, bytes: number, next: NextFunction): void {
    if (bytes <= light) return next();
    const leave = () => {
      clearTimeout(timer);
      const index = waiting.indexOf(entry);
      if (index >= 0) waiting.splice(index, 1);
    };
    const entry: Waiting = {
      bytes,
      start: () => {
        leave();
        res.off("close", leave);
        hold(res, bytes);
        next();
      },
    };
    const timer = setTimeout(() => {
      leave();
      res.setHeader("Retry-After", "5");
      res.status(503).json(BUSY);
    }, waitMs);
    res.once("close", leave);
    waiting.push(entry);
    startNext();
  }

  return {
    track(req, res, next) {
      const end = res.end;
      // The estimate is only that: from here on, count what is really sent.
      res.end = function (this: Response, ...args: unknown[]) {
        const [body] = args;
        const bytes = typeof body === "string" || Buffer.isBuffer(body) ? Buffer.byteLength(body) : 0;
        if (bytes > light || held.has(res)) hold(res, bytes);
        return Reflect.apply(end, this, args) as Response;
      } as typeof res.end;
      const chunked = req.headers["transfer-encoding"] !== undefined; // then its size is unknown
      admit(res, chunked ? UNKNOWN_BODY : Number(req.headers["content-length"] ?? 0), next);
    },
    reserve: (estimate) => (req, res, next) => admit(res, estimate(req), next),
  };
}

/** The one budget the whole server shares. */
export const memoryBudget = createMemoryBudget();
