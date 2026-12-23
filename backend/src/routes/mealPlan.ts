import { Router } from "express";
import { db } from "../db.js";
import { atRowLimit, ownerId } from "../owner.js";
import { isOptionalNumber, optionalText } from "../requestBody.js";
import { mondayOf, todayIso } from "../services/dateUtils.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { NOTE_MAX, RECIPE_LIMITS } from "../services/recipeLimits.js";
import { ROW_BYTES, sentBytes, shortened, textError } from "../services/textLimits.js";
import { MEAL_TYPES, type MealPlanEntryRow } from "../types.js";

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
  remove: `DELETE FROM meal_plan_entry WHERE ${SLOT}`,
  andOwner: "",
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
  remove: `DELETE FROM user_meal_plan_entry WHERE ${SLOT} AND user_id = ?`,
  andOwner: " AND mpe.user_id = ?",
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
  const entries = db.prepare(`${sql.entries}week_start_date = ?${sql.andOwner}`).all(week, ...who);
  res.json({ weekStartDate: week, entries });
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
}

function upsertError(body: UpsertBody): string | null {
  if (!isOptionalNumber(body.recipeId)) return "recipeId must be a number";
  if (!isOptionalNumber(body.servingsOverride)) return "servingsOverride must be a number";
  if (typeof body.servingsOverride === "number" && !(body.servingsOverride > 0)) {
    return "servingsOverride must be positive";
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
}

/** One end of a move, checked against the same rules the slot routes use. */
function moveSide(body: MoveBody, side: "from" | "to") {
  const day = side === "from" ? body.fromDay : body.toDay;
  const mealType = side === "from" ? body.fromMealType : body.toMealType;
  if (typeof day !== "number" || !isDayOfWeek(day)) return { error: `${side}: day must be 0 (Mon) through 6 (Sun)` };
  if (typeof mealType !== "string" || !MEAL_TYPES.includes(mealType as (typeof MEAL_TYPES)[number])) {
    return { error: `${side}: mealType must be one of: ${MEAL_TYPES.join(", ")}` };
  }
  return { day, mealType };
}

// POST /api/meal-plan/move
// The two slots trade places in a single request, so the page makes one write
// instead of two that can half-succeed. A signed-in user moves their own plan.
mealPlanRouter.post("/move", (req, res) => {
  const body = req.body as MoveBody;
  const week = typeof body.week === "string" ? mondayOrNull(body.week) : null;
  if (!week) return res.status(400).json({ error: WEEK_ERROR });

  const from = moveSide(body, "from");
  if ("error" in from) return res.status(400).json({ error: from.error });
  const to = moveSide(body, "to");
  if ("error" in to) return res.status(400).json({ error: to.error });
  if (from.day === to.day && from.mealType === to.mealType) {
    return res.status(400).json({ error: "from and to must be different slots" });
  }

  const owner = ownerId(req);
  const { sql, who } = scope(owner);
  const findEntry = (day: number, mealType: string) =>
    db.prepare(`${sql.entries}${SLOT}${sql.andOwner}`).get(week, day, mealType, ...who) as
      | MealPlanEntryRow
      | undefined;

  const swap = db.transaction(() => {
    const leaving = findEntry(from.day, from.mealType);
    const arriving = findEntry(to.day, to.mealType);
    // Writing each end back over the other, nothing to do when both are empty.
    const write = (day: number, mealType: string, entry: MealPlanEntryRow | undefined) => {
      if (!entry) return void db.prepare(sql.remove).run(week, day, mealType, ...who);
      db.prepare(sql.upsert).run({
        owner,
        week,
        day,
        mealType,
        recipeId: entry.recipe_id,
        servingsOverride: entry.servings_override,
        note: optionalText(entry.note),
        // The note travels with the meal, so it is written rather than kept.
        keepNote: 0,
      });
    };
    write(to.day, to.mealType, leaving);
    write(from.day, from.mealType, arriving);
  });
  // One transaction: a failure halfway leaves both slots exactly as they were.
  swap();

  res.json({
    from: findEntry(from.day, from.mealType) ?? null,
    to: findEntry(to.day, to.mealType) ?? null,
  });
});

// PUT /api/meal-plan/:week/:day/:mealType
// Upserts a single day+meal slot. A signed-in user has their own plan. The
// household's (no login) is shared on purpose: whoever saves last wins, same as
// editing a shared doc; see README.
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
    if (!exists) return res.status(400).json({ error: "recipeId does not exist" });
  }

  const findEntry = () =>
    db.prepare(`${sql.entries}${SLOT}${sql.andOwner}`).get(week, day, mealType, ...who) as
      | MealPlanEntryRow
      | undefined;
  const existing = findEntry();
  if (atRowLimit("user_meal_plan_entry", owner) && !existing) {
    return res.status(429).json({ error: "Meal plan limit reached - clear some slots to add more." });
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

  res.json(findEntry());
});

mealPlanRouter.delete("/:week/:day/:mealType", (req, res) => {
  const { week, day, mealType } = slotOf(req.params);
  const error = slotError(week, day, mealType);
  if (error || !week) return res.status(400).json({ error });

  const { sql, who } = scope(ownerId(req));
  db.prepare(sql.remove).run(week, day, mealType, ...who);

  res.status(204).send();
});
