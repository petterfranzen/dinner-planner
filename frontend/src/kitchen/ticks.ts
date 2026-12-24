import { useEffect } from "react";
import { api, ApiError } from "../api/client";
import { currentWeekStart } from "../dateUtils";
import type { Part } from "../lib/aisles";
import { currentTurn } from "../lib/session";
import { keysLike, read, useStored, write } from "../lib/store";
import { toast } from "../ui/toast";
import type { ShoppingOp, ShoppingState } from "../types";

/**
 * What is ticked and what people wrote on the list themselves. The server has it for
 * the whole household. A shop often has no connection, so every tap is first written
 * down here with its time, shown at once, and sent when that works. The server lets
 * the newest tap win, so sending late or twice does no harm.
 */

interface Waiting {
  week: string;
  op: ShoppingOp;
}
const NONE: Waiting[] = [];
const WAITING = "waiting";
const stateKey = (week: string) => `state:${week}`;
const AT_ONCE = 200; // the most the server takes in one go

const subject = (op: ShoppingOp) => (op.type === "tick" ? `tick ${op.key}` : op.id);

/** Writes down what was tapped, in place of anything still waiting about the same thing. */
export function tapped(week: string, op: ShoppingOp): void {
  waitWith(week, op);
  void sendWaiting().catch(() => {});
}

function waitWith(week: string, op: ShoppingOp): void {
  const others = read(WAITING, NONE).filter((w) => !(w.week === week && subject(w.op) === subject(op)));
  write(WAITING, [...others, { week, op }]);
}

export interface OwnItem {
  id: string;
  text: string;
  ticked: boolean;
}

/** How the list is once everything waiting has been sent. */
function shown(state: ShoppingState | null, waiting: Waiting[], week: string) {
  const ticks = new Map<string, Part[]>();
  for (const key of state?.ticks ?? []) ticks.set(key, state?.bought && Object.hasOwn(state.bought, key) ? state.bought[key] : []);
  const items = new Map<string, OwnItem>((state?.items ?? []).map((item) => [item.id, item]));
  for (const { op } of waiting.filter((w) => w.week === week)) {
    if (op.type === "removeItem") items.delete(op.id);
    else if (op.type === "item") items.set(op.id, { id: op.id, text: op.text, ticked: op.ticked });
    else if (op.ticked) ticks.set(op.key, op.bought ?? []);
    else ticks.delete(op.key);
  }
  return { ticks, items: [...items.values()] };
}

export function useTicks(week: string) {
  const [state] = useStored<ShoppingState | null>(stateKey(week), null);
  const [waiting] = useStored(WAITING, NONE);
  return shown(state, waiting, week);
}
export const ownItems = (week: string) => shown(read<ShoppingState | null>(stateKey(week), null), read(WAITING, NONE), week).items;

// ---- sending ----

/** One request at a time, so that an older answer never comes after a newer one. */
let line: Promise<unknown> = Promise.resolve();
let lineOf = currentTurn();

function inLine<T>(run: () => Promise<T>): Promise<T> {
  // What was asked for before the page changed hands may never be answered.
  if (lineOf !== currentTurn()) {
    line = Promise.resolve();
    lineOf = currentTurn();
  }
  const result = line.then(run);
  line = result.catch(() => {});
  return result;
}

/** The same taps will never be accepted. Anything else is worth another try. */
const isRefused = (error: unknown): error is ApiError =>
  error instanceof ApiError && (error.status === 400 || (error.status === 429 && error.body.full === true));

async function deliver(week: string, sent: Waiting[]): Promise<void> {
  try {
    const state = await api.sendShopping(week, sent.map((w) => w.op));
    write(stateKey(week), state);
  } catch (error) {
    if (!isRefused(error)) throw error;
    if (sent.length > 1) {
      // All or nothing: find the ones it is about, and get the rest through.
      const half = Math.ceil(sent.length / 2);
      await deliver(week, sent.slice(0, half));
      return deliver(week, sent.slice(half));
    }
    toast(error.message);
  }
  // Something tapped again meanwhile is another one, and stays.
  const done = new Set(sent.map((w) => JSON.stringify(w)));
  write(WAITING, read(WAITING, NONE).filter((w) => !done.has(JSON.stringify(w))));
}

/** Gives the weeks it got an answer about. */
async function send(): Promise<Set<string>> {
  const heard = new Set<string>();
  for (;;) {
    const waiting = read(WAITING, NONE);
    if (waiting.length === 0) return heard;
    const { week } = waiting[0];
    await deliver(week, waiting.filter((w) => w.week === week).slice(0, AT_ONCE));
    heard.add(week);
  }
}

export const sendWaiting = () => inLine(send);

/** Sends what is waiting, and fetches what the others did. */
export function loadTicks(week: string): Promise<void> {
  adopt();
  return inLine(async () => {
    const heard = await send();
    if (!heard.has(week)) write(stateKey(week), await api.getShoppingState(week));
  });
}

/** Keeps trying as long as the app is open, on whatever page. */
export function useSending(): void {
  useEffect(() => {
    const run = () => void (document.visibilityState === "visible" && read(WAITING, NONE).length > 0 && sendWaiting().catch(() => {}));
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", run);
    const again = setInterval(run, 20_000);
    return () => {
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", run);
      clearInterval(again);
    };
  }, []);
}

/** Before signing out or moving: a last try, but nobody waits long for it. */
export async function sendLast(): Promise<void> {
  adopt();
  if (read(WAITING, NONE).length === 0) return;
  await Promise.race([sendWaiting().catch(() => {}), new Promise((done) => setTimeout(done, 4000))]);
}

// ---- from before the server had them ----

/**
 * Versions up to December 2026 kept these in the browser only: "added:<week>" with
 * lines, and "ticked:<week>" with names or amounts by name. Sent with the oldest
 * time there is, so that they never win over what somebody tapped since.
 */
function adopt(): void {
  const now = currentWeekStart();
  for (const key of [...keysLike("added:"), ...keysLike("ticked:")]) {
    const [kind, week] = key.split(":");
    const kept = read<unknown>(key, null);
    write(key, null);
    if (week < now || !kept) continue;
    if (kind === "added") {
      for (const text of kept as string[]) waitWith(week, { type: "item", id: newId(), text, ticked: false, at: 1 });
    } else {
      const ticks = Array.isArray(kept) ? (kept as string[]).map((name) => [name, []] as const) : Object.entries(kept as Record<string, Part[]>);
      for (const [name, bought] of ticks) {
        const own = name.startsWith("added ") && ownItems(week).find((item) => `added ${item.text}` === name);
        waitWith(week, own ? { type: "item", ...own, ticked: true, at: 1 } : { type: "tick", key: name, ticked: true, bought: [...bought], at: 1 });
      }
    }
  }
}

/** crypto.randomUUID is missing on a plain http address, such as a server at home. */
export function newId(): string {
  if ("randomUUID" in crypto) return crypto.randomUUID();
  const hex = [...(crypto as Crypto).getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}
