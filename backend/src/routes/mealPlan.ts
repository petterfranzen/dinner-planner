import { Router } from "express";
import { db } from "../db.js";
import { atRowLimit, ownerId } from "../owner.js";
import { isOptionalNumber, optionalText } from "../requestBody.js";
import { mondayOf, todayIso } from "../services/dateUtils.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { MOST_SERVINGS, NOTE_MAX, RECIPE_LIMITS } from "../services/recipeLimits.js";
import { ROW_BYTES, sentBytes, shortened, textError } from "../services/textLimits.js";
import { entryVersion, isStale } from "../services/version.js";
import { MEAL_TYPES, type MealPlanEntryRow } from "../types.js";
import { say } from "../messages.js";

export const mealPlanRouter = Router();

const WEEK_ERROR = "week must be a date (YYYY-MM-DD)";

const SLOT = "week_start_date = ? AND day_of_week = ? AND meal_type = ?";
const SAVE = `DO UPDATE SET recipe_id = @recipeId, servings_override = @servingsOverride,
             note = CASE WHEN @keepNote THEN note ELSE @note END`;

// A week is loaded at once, so older over-long text in it comes back shortened.
const ENTRY_COLUMNS = `mpe.id, mpe.week_start_date, mpe.day_of_week, mpe.meal_type, mpe.recipe_id, mpe.servings_override,
            ${shortened("mpe.note", NOTE_MAX)} AS note,
            ${shortened("r.title", RECIPE_LIMITS.titleMax)} AS recipe_title, r.servings AS recipe_servings`;

const ENTRY_BYTES = `COALESCE(SUM(${sentBytes("mpe.note", NOTE_MAX)}
            + ${sentBytes("r.title", RECIPE_LIMITS.titleMax)} + ${ROW_BYTES}), 0) AS bytes`;

/** More days than anyone reads through before deleting a recipe. */
const MOST_PLANNED = 100;

// The same statements for the household and for a user; the user's id, when
// there is one, is always the last positional parameter. An entry only shows a
// recipe that has the same owner.
const HOUSEHOLD = {
  entries: `SELECT ${ENTRY_COLUMNS}
            FROM meal_plan_entry mpe
            LEFT JOIN recipe r ON r.id = mpe.recipe_id AND r.user_id IS NULL
            WHERE `,
  size: `SELECT ${ENTRY_BYTES}
            FROM meal_plan_entry mpe
            LEFT JOIN recipe r ON r.id = mpe.recipe_id AND r.user_id IS NULL
            WHERE `,
  recipeExists: "SELECT 1 FROM recipe WHERE id = ? AND user_id IS NULL",
  upsert: `INSERT INTO meal_plan_entry (week_start_date, day_of_week, meal_type, recipe_id, servings_override, note)
           VALUES (@week, @day, @mealType, @recipeId, @servingsOverride, @note)
           ON CONFLICT (week_start_date, day_of_week, meal_type) ${SAVE}`,
  stored: `SELECT recipe_id, servings_override, note FROM meal_plan_entry WHERE ${SLOT}`,
  remove: `DELETE FROM meal_plan_entry WHERE ${SLOT}`,
  andOwner: "",
  planned: `SELECT date(week_start_date, '+' || day_of_week || ' days') AS date, meal_type AS mealType
            FROM meal_plan_entry WHERE recipe_id = ? AND date >= ? ORDER BY date, meal_type LIMIT ${MOST_PLANNED}`,
};
const USER: typeof HOUSEHOLD = {
  entries: `SELECT ${ENTRY_COLUMNS}
            FROM user_meal_plan_entry mpe
            LEFT JOIN recipe r ON r.id = mpe.recipe_id AND r.user_id = mpe.user_id
            WHERE `,
  size: `SELECT ${ENTRY_BYTES}
            FROM user_meal_plan_entry mpe
            LEFT JOIN recipe r ON r.id = mpe.recipe_id AND r.user_id = mpe.user_id
            WHERE `,
  recipeExists: "SELECT 1 FROM recipe WHERE id = ? AND user_id = ?",
  upsert: `INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, meal_type, recipe_id, servings_override, note)
           VALUES (@owner, @week, @day, @mealType, @recipeId, @servingsOverride, @note)
           ON CONFLICT (user_id, week_start_date, day_of_week, meal_type) ${SAVE}`,
  stored: `SELECT recipe_id, servings_override, note FROM user_meal_plan_entry WHERE ${SLOT} AND user_id = ?`,
  remove: `DELETE FROM user_meal_plan_entry WHERE ${SLOT} AND user_id = ?`,
  andOwner: " AND mpe.user_id = ?",
  planned: `SELECT date(week_start_date, '+' || day_of_week || ' days') AS date, meal_type AS mealType
            FROM user_meal_plan_entry WHERE recipe_id = ? AND date >= ? AND user_id = ? ORDER BY date, meal_type LIMIT ${MOST_PLANNED}`,
};

const scope = (owner: number | null) =>
  owner === null ? { sql: HOUSEHOLD, who: [] } : { sql: USER, who: [owner] };

/** The Monday of the given date, or null when it isn't a valid date. */
function mondayOrNull(raw: string): string | null {
  try {
    return mondayOf(raw);
  } catch {
    return null;
  }
}

function weekParam(req: { query: { week?: unknown } }): string | null {
  if (req.query.week === undefined) return mondayOf(todayIso());
  return typeof req.query.week === "string" ? mondayOrNull(req.query.week) : null;
}

const withVersion = (entry: MealPlanEntryRow) => ({ ...entry, version: entryVersion(entry) });

/** What is planned in a slot now, or null. */
function entryIn(owner: number | null, week: string, day: number, mealType: string) {
  const { sql, who } = scope(owner);
  const entry = db.prepare(`${sql.entries}${SLOT}${sql.andOwner}`).get(week, day, mealType, ...who) as
    | MealPlanEntryRow
    | undefined;
  return entry ? withVersion(entry) : null;
}

const SLOT_CHANGED = say("Someone changed this day while you had it open.");

const roomForWeek = memoryBudget.reserve((req) => {
  const week = weekParam(req);
  if (!week) return 0; // refused below
  const { sql, who } = scope(ownerId(req));
  const row = db.prepare(`${sql.size}week_start_date = ?${sql.andOwner}`).get(week, ...who) as { bytes: number } | undefined;
  return row?.bytes ?? 0;
});

// GET /api/meal-plan?week=YYYY-MM-DD
// Returns every entry for that week plus the recipe title/servings so the
// frontend doesn't need a second round trip per cell.
mealPlanRouter.get("/", roomForWeek, (req, res) => {
  const week = weekParam(req);
  if (!week) return res.status(400).json({ error: WEEK_ERROR });
  const { sql, who } = scope(ownerId(req));
  const entries = db.prepare(`${sql.entries}week_start_date = ?${sql.andOwner}`).all(week, ...who) as MealPlanEntryRow[];
  res.json({ weekStartDate: week, entries: entries.map(withVersion) });
});

// GET /api/meal-plan/planned/12?from=YYYY-MM-DD
// The meals from that day on that lose their dish if the recipe is deleted.
mealPlanRouter.get("/planned/:recipeId", (req, res) => {
  const from = req.query.from;
  if (typeof from !== "string" || !mondayOrNull(from)) return res.status(400).json({ error: "from must be a date (YYYY-MM-DD)" });
  const { sql, who } = scope(ownerId(req));
  res.json({ meals: db.prepare(sql.planned).all(Number(req.params.recipeId), from, ...who) });
});

interface SlotParams {
  week: string;
  day: string;
  mealType: string;
}

/** The week/day/meal slot a `/:week/:day/:mealType` route addresses. */
function slotOf(params: SlotParams) {
  return { week: mondayOrNull(params.week), day: Number(params.day), mealType: params.mealType };
}

function isDayOfWeek(day: number): boolean {
  return Number.isInteger(day) && day >= 0 && day <= 6;
}

function slotError(week: string | null, day: number, mealType: string): string | null {
  if (!week) return WEEK_ERROR;
  if (!isDayOfWeek(day)) return "day must be 0 (Mon) through 6 (Sun)";
  if (!MEAL_TYPES.includes(mealType as (typeof MEAL_TYPES)[number])) {
    return `mealType must be one of: ${MEAL_TYPES.join(", ")}`;
  }
  return null;
}

interface UpsertBody {
  recipeId?: unknown;
  servingsOverride?: unknown;
  note?: unknown;
  /** The version being replaced (see version.ts); null when the slot was empty. */
  version?: unknown;
}

function upsertError(body: UpsertBody): string | null {
  if (!isOptionalNumber(body.recipeId)) return "recipeId must be a number";
  if (!isOptionalNumber(body.servingsOverride)) return "servingsOverride must be a number";
  if (typeof body.servingsOverride === "number" && !(body.servingsOverride > 0)) {
    return "servingsOverride must be positive";
  }
  if (typeof body.servingsOverride === "number" && body.servingsOverride > MOST_SERVINGS) {
    return say("A dinner can be for {max} at most.", { max: MOST_SERVINGS });
  }
  if (body.note != null && typeof body.note !== "string") return "note must be a string";
  return null;
}

interface MoveBody {
  week?: unknown;
  fromDay?: unknown;
  fromMealType?: unknown;
  toDay?: unknown;
  toMealType?: unknown;
  /** The versions seen in the two slots (see version.ts); null for an empty one. */
  fromVersion?: unknown;
  toVersion?: unknown;
}

// POST /api/meal-plan/move
// Two slots of a week trade places, in one transaction: a dinner is never lost
// halfway. Moving to an empty slot is a trade with nothing. With versions, a slot
// someone else has changed since gives a 409 and nothing moves.
mealPlanRouter.post("/move", (req, res) => {
  const body = (req.body ?? {}) as MoveBody;
  const week = typeof body.week === "string" ? mondayOrNull(body.week) : null;
  // A day sent as text is not a day, and a list with a meal in it is not a meal.
  const slot = (day: unknown, mealType: unknown) => ({
    day: typeof day === "number" ? day : NaN,
    mealType: typeof mealType === "string" ? mealType : "",
  });
  const from = slot(body.fromDay, body.fromMealType);
  const to = slot(body.toDay, body.toMealType);
  const error = slotError(week, from.day, from.mealType) ?? slotError(week, to.day, to.mealType);
  if (error || !week) return res.status(400).json({ error });
  if (from.day === to.day && from.mealType === to.mealType) {
    return res.status(400).json({ error: "from and to must be different slots" });
  }

  const owner = ownerId(req);
  const { sql, who } = scope(owner);
  const shown = ({ day, mealType }: typeof from) => entryIn(owner, week, day, mealType);
  const now = { from: shown(from), to: shown(to) };
  if (isStale(body.fromVersion, now.from?.version ?? null) || isStale(body.toVersion, now.to?.version ?? null)) {
    return res.status(409).json({ error: SLOT_CHANGED, current: now });
  }

  type Stored = Pick<MealPlanEntryRow, "recipe_id" | "servings_override" | "note">;
  // As stored, not as shown: an older over-long note moves whole.
  const stored = ({ day, mealType }: typeof from) =>
    db.prepare(sql.stored).get(week, day, mealType, ...who) as Stored | undefined;
  const write = ({ day, mealType }: typeof from, entry: Stored | undefined) => {
    if (!entry) return db.prepare(sql.remove).run(week, day, mealType, ...who);
    return db.prepare(sql.upsert).run({
      owner,
      week,
      day,
      mealType,
      recipeId: entry.recipe_id,
      servingsOverride: entry.servings_override,
      note: entry.note,
      keepNote: 0,
    });
  };
  db.transaction(() => {
    const [leaving, arriving] = [stored(from), stored(to)];
    write(to, leaving);
    write(from, arriving);
  })();

  res.json({ from: shown(from), to: shown(to) });
});

// PUT /api/meal-plan/:week/:day/:mealType
// Upserts a single day+meal slot. Two people can plan the same slot: with a
// `version` the second is told so, without one whoever saves last wins; see README.
mealPlanRouter.put("/:week/:day/:mealType", (req, res) => {
  const { week, day, mealType } = slotOf(req.params);
  const error = slotError(week, day, mealType);
  if (error || !week) return res.status(400).json({ error });

  const body = req.body as UpsertBody;
  const bodyError = upsertError(body);
  if (bodyError) return res.status(400).json({ error: bodyError });

  const owner = ownerId(req);
  const { sql, who } = scope(owner);
  if (body.recipeId != null) {
    const exists = db.prepare(sql.recipeExists).get(body.recipeId, ...who);
    if (!exists) return res.status(400).json({ error: say("recipeId does not exist"), gone: true });
  }

  const existing = entryIn(owner, week, day, mealType);
  if (isStale(body.version, existing?.version ?? null)) {
    return res.status(409).json({ error: SLOT_CHANGED, current: existing });
  }
  if (atRowLimit("user_meal_plan_entry", owner) && !existing) {
    return res.status(429).json({ error: say("Meal plan limit reached - clear some slots to add more.") });
  }

  // A client changing only the servings sends the note back as it was shown. For
  // an older over-long note that is the shortened one: keep what is stored.
  const note = optionalText(body.note);
  const keepNote = note !== null && note === optionalText(existing?.note);
  const noteError = keepNote ? null : textError("Note", note, NOTE_MAX);
  if (noteError) return res.status(400).json({ error: noteError });

  db.prepare(sql.upsert).run({
    owner,
    week,
    day,
    mealType,
    recipeId: (body.recipeId as number | null | undefined) ?? null,
    servingsOverride: (body.servingsOverride as number | null | undefined) ?? null,
    note,
    keepNote: keepNote ? 1 : 0,
  });

  res.json(entryIn(owner, week, day, mealType));
});

mealPlanRouter.delete("/:week/:day/:mealType", (req, res) => {
  const { week, day, mealType } = slotOf(req.params);
  const error = slotError(week, day, mealType);
  if (error || !week) return res.status(400).json({ error });

  const owner = ownerId(req);
  const { sql, who } = scope(owner);
  if (req.query.version !== undefined) {
    const current = entryIn(owner, week, day, mealType);
    if (current && isStale(req.query.version, current.version)) {
      return res.status(409).json({ error: SLOT_CHANGED, current });
    }
  }
  db.prepare(sql.remove).run(week, day, mealType, ...who);

  res.status(204).send();
});
