import { db } from "../db.js";
import { mondayOf, todayIso } from "./dateUtils.js";
import { RECIPE_LIMITS } from "./recipeLimits.js";
import { ROW_BYTES, textError } from "./textLimits.js";
import { say } from "../messages.js";

// Ticks and own items on the shopping list, shared by a household. Phones send what
// was tapped and when, often late: a shop's basement has no connection. The newest
// tap wins, so the order things arrive in doesn't matter, nor does sending them twice.

/** An amount something had when it was ticked. If the plan grows later, the app sees that more is needed. */
export interface Bought {
  quantity: number | null;
  unit: string | null;
}

/** What was ticked and for which dishes, so that it can still be shown when the plan no longer needs it. */
export interface About {
  name: string;
  /** The titles are kept too: the recipe may be deleted. */
  dishes: { id: number; title: string }[];
}

export interface ShoppingState {
  weekStartDate: string;
  ticks: string[];
  /** For the ticks that came with amounts, by key. */
  bought: Record<string, Bought[]>;
  /** For the ticks that said what they were about, by key. */
  about: Record<string, About>;
  items: { id: string; text: string; ticked: boolean }[];
}

export type Op =
  | { type: "tick"; key: string; ticked: boolean; at: number; bought?: Bought[]; about?: About }
  | { type: "item"; id: string; text: string; ticked: boolean; at: number }
  | { type: "removeItem"; id: string; at: number };

const OPS_MAX = 200;
const KEY_MAX = 200;
const TEXT_MAX = 200;
const BOUGHT_MAX = 20;
const DISHES_MAX = 7;
const KEPT_WEEKS = 8;
const LIMITS = {
  items: 200, // in one week, on the list
  ticks: 500,
  weekRows: 2000, // with those taken back or removed
  allRows: 10_000, // in all weeks
};

/** No room for more. Nothing was changed. */
export class ShoppingFullError extends Error {}

// ---- checking what was sent ----

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const text = (label: string, value: unknown, max: number): string | null =>
  typeof value !== "string" || value.trim() === "" ? `${label} must be a non-empty string` : textError("Ingredient text", value, max);

const isBought = (value: unknown): value is Bought[] =>
  Array.isArray(value) &&
  value.length <= BOUGHT_MAX &&
  value.every(
    (part) =>
      isObject(part) &&
      (part.quantity === null || Number.isFinite(part.quantity)) &&
      (part.unit === null ||
        (typeof part.unit === "string" && textError("Ingredient unit", part.unit, RECIPE_LIMITS.ingredientUnitMax) === null)),
  );

const isAbout = (value: unknown): value is About =>
  isObject(value) &&
  text("The name", value.name, KEY_MAX) === null &&
  Array.isArray(value.dishes) &&
  value.dishes.length <= DISHES_MAX &&
  value.dishes.every((dish) => isObject(dish) && Number.isSafeInteger(dish.id) && text("The title", dish.title, TEXT_MAX) === null);

function opError(op: unknown): string | null {
  if (!isObject(op)) return "Each op must be an object";
  if (!Number.isSafeInteger(op.at) || (op.at as number) < 0) return "op.at must be a time in milliseconds";
  if (op.type !== "removeItem" && op.type !== "tick" && op.type !== "item") return "Unknown op.type";
  if (op.type === "tick") {
    if (op.bought !== undefined && !isBought(op.bought)) return "op.bought must be a list of amounts";
    if (op.about !== undefined && !isAbout(op.about)) return "op.about must be a name and a list of dishes";
  } else if (typeof op.id !== "string" || !UUID.test(op.id)) return "op.id must be a UUID";
  if (op.type !== "removeItem" && typeof op.ticked !== "boolean") return "op.ticked must be true or false";
  if (op.type === "tick") return text("op.key", op.key, KEY_MAX);
  return op.type === "item" ? text("The item", op.text, TEXT_MAX) : null;
}

/** Why these can't be stored, or null if they can. */
export function opsError(ops: unknown): string | null {
  if (!Array.isArray(ops)) return "body.ops must be a list";
  if (ops.length > OPS_MAX) return `Too many ops at once (maximum ${OPS_MAX}).`;
  for (const op of ops) {
    const error = opError(op);
    if (error) return error;
  }
  return null;
}

// ---- how long it is kept ----

function oldestKept(): string {
  const monday = new Date(`${mondayOf(todayIso())}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - 7 * KEPT_WEEKS);
  return monday.toISOString().slice(0, 10);
}

export const tooOld = (week: string) => week < oldestKept();

/** Nobody needs last season's ticks. On start, and whenever someone changes a list. */
export function removeOldShopping(): void {
  const oldest = oldestKept();
  for (const table of ["shopping_tick", "shopping_item"]) {
    db.prepare(`DELETE FROM ${table} WHERE week_start_date < ?`).run(oldest);
  }
}

// ---- reading and writing ----

// As in the unique indexes: no user is 0, which no user has.
const HERE = "IFNULL(user_id, 0) = ? AND week_start_date = ?";
const here = (owner: number | null, week: string) => [owner ?? 0, week] as const;

/** About how large the state is, without loading it. */
export function stateBytes(owner: number | null, week: string): number {
  return db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(2 * OCTET_LENGTH(key) + COALESCE(OCTET_LENGTH(bought), 0)
                                    + COALESCE(OCTET_LENGTH(key) + OCTET_LENGTH(about), 0) + 10), 0)
                 FROM shopping_tick WHERE ${HERE} AND ticked = 1)
            + (SELECT COALESCE(SUM(OCTET_LENGTH(text) + ${ROW_BYTES}), 0)
                 FROM shopping_item WHERE ${HERE} AND removed = 0)`,
    )
    .pluck()
    .get(...here(owner, week), ...here(owner, week)) as number;
}

export function shoppingState(owner: number | null, week: string): ShoppingState {
  const ticks = db
    .prepare(`SELECT key, bought, about FROM shopping_tick WHERE ${HERE} AND ticked = 1 ORDER BY id`)
    .all(...here(owner, week)) as { key: string; bought: string | null; about: string | null }[];
  const items = db
    .prepare(`SELECT item_id AS id, text, ticked FROM shopping_item WHERE ${HERE} AND removed = 0 ORDER BY shopping_item.id`)
    .all(...here(owner, week)) as { id: string; text: string; ticked: number }[];
  const byKey = (column: "bought" | "about") =>
    Object.fromEntries(ticks.flatMap((tick) => (tick[column] ? [[tick.key, JSON.parse(tick[column])]] : [])));
  return {
    weekStartDate: week,
    ticks: ticks.map((tick) => tick.key),
    bought: byKey("bought"),
    about: byKey("about"),
    items: items.map((item) => ({ ...item, ticked: item.ticked === 1 })),
  };
}

type Counts = Record<keyof typeof LIMITS, number>;

function counts(owner: number | null, week: string): Counts {
  const count = (table: string, where: string, ...values: unknown[]) =>
    db.prepare(`SELECT COUNT(*) FROM ${table} WHERE ${where}`).pluck().get(...values) as number;
  const inWeek = here(owner, week);
  const all = "IFNULL(user_id, 0) = ?";
  return {
    items: count("shopping_item", `${HERE} AND removed = 0`, ...inWeek),
    ticks: count("shopping_tick", `${HERE} AND ticked = 1`, ...inWeek),
    weekRows: count("shopping_item", HERE, ...inWeek) + count("shopping_tick", HERE, ...inWeek),
    allRows: count("shopping_item", all, owner ?? 0) + count("shopping_tick", all, owner ?? 0),
  };
}

/** Stores all of these, or throws a ShoppingFullError and stores none. */
export function applyOps(owner: number | null, week: string, ops: Op[]): void {
  // Taps with the same time: the one that comes last wins, as in one batch it was last.
  const tick = db.prepare(
    `INSERT INTO shopping_tick (user_id, week_start_date, key, ticked, bought, about, at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (IFNULL(user_id, 0), week_start_date, key)
     DO UPDATE SET ticked = excluded.ticked, bought = excluded.bought, about = excluded.about, at = excluded.at WHERE excluded.at >= at`,
  );
  const item = db.prepare(
    `INSERT INTO shopping_item (user_id, week_start_date, item_id, text, ticked, at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (IFNULL(user_id, 0), week_start_date, item_id)
     DO UPDATE SET text = excluded.text, ticked = excluded.ticked, at = excluded.at WHERE excluded.at >= at AND removed = 0`,
  );
  // Whatever the time: what was removed stays removed, also when it is heard of only later.
  const remove = db.prepare(
    `INSERT INTO shopping_item (user_id, week_start_date, item_id, text, ticked, removed, at) VALUES (?, ?, ?, '', 0, 1, ?)
     ON CONFLICT (IFNULL(user_id, 0), week_start_date, item_id) DO UPDATE SET text = '', ticked = 0, removed = 1, at = excluded.at`,
  );
  const now = Date.now();
  db.transaction(() => {
    removeOldShopping();
    const before = counts(owner, week);
    for (const op of ops) {
      const at = Math.min(op.at, now); // a phone whose clock is ahead must not win for ever
      if (op.type === "removeItem") remove.run(owner, week, op.id.toLowerCase(), at);
      else if (op.type === "item") item.run(owner, week, op.id.toLowerCase(), op.text.trim(), op.ticked ? 1 : 0, at);
      else {
        const bought = op.ticked && op.bought?.length ? op.bought.map(({ quantity, unit }) => ({ quantity, unit })) : null;
        const about = op.ticked && op.about ? { name: op.about.name, dishes: op.about.dishes.map(({ id, title }) => ({ id, title })) } : null;
        tick.run(owner, week, op.key, op.ticked ? 1 : 0, bought && JSON.stringify(bought), about && JSON.stringify(about), at);
      }
    }
    const after = counts(owner, week);
    // Only what grew is refused, so a full list can always be made shorter.
    for (const name of Object.keys(LIMITS) as (keyof Counts)[]) {
      if (after[name] > LIMITS[name] && after[name] > before[name]) {
        throw new ShoppingFullError(say("The shopping list is full. Remove something first."));
      }
    }
  })();
}
