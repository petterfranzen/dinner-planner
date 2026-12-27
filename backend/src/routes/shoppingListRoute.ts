import { Router, type Request } from "express";
import { db } from "../db.js";
import { householdId, ownerId } from "../owner.js";
import { mondayOf, todayIso } from "../services/dateUtils.js";
import { memoryBudget } from "../middleware/memoryBudget.js";
import { buildShoppingList, shoppingListBytes } from "../services/shoppingList.js";
import { toCsv, toPlainText } from "../services/icaExport.js";
import { applyOps, opsError, ShoppingFullError, shoppingState, stateBytes, tooOld, type Op } from "../services/shoppingState.js";
import { langOf, say } from "../messages.js";

export const shoppingListRouter = Router();

// Joined on the owner too, so an entry can't read through another's recipe.
const HOUSEHOLD_PLAN = `
  SELECT mpe.recipe_id AS recipeId, mpe.servings_override AS servingsOverride
  FROM meal_plan_entry mpe
  JOIN recipe r ON r.id = mpe.recipe_id AND r.user_id IS NULL
  WHERE mpe.week_start_date = ?`;
const USER_PLAN = `
  SELECT mpe.recipe_id AS recipeId, mpe.servings_override AS servingsOverride
  FROM user_meal_plan_entry mpe
  JOIN recipe r ON r.id = mpe.recipe_id AND r.user_id = mpe.user_id
  WHERE mpe.week_start_date = ? AND mpe.user_id = ?`;

function plannedRecipesForWeek(week: string, owner: number | null) {
  const rows = owner === null ? db.prepare(HOUSEHOLD_PLAN).all(week) : db.prepare(USER_PLAN).all(week, owner);
  return rows as { recipeId: number; servingsOverride: number | null }[];
}

const weekOf = (req: Request) => mondayOf(typeof req.query.week === "string" ? req.query.week : todayIso());

const roomForList = memoryBudget.reserve((req) => shoppingListBytes(plannedRecipesForWeek(weekOf(req), ownerId(req))));

// GET /api/shopping-list?week=YYYY-MM-DD
shoppingListRouter.get("/", roomForList, (req, res) => {
  const week = weekOf(req);
  const planned = plannedRecipesForWeek(week, ownerId(req));
  // The raw lines behind each item would triple the response, and no client uses them.
  const items = buildShoppingList(planned).map(({ sources: _sources, ...item }) => item);
  res.json({ weekStartDate: week, items });
});

const roomForState = memoryBudget.reserve((req) => stateBytes(ownerId(req), weekOf(req)));

// GET /api/shopping-list/state?week=YYYY-MM-DD
// What is ticked, and what people wrote on the list themselves. `household` says whose
// list it is; taps are sent back with it.
const answer = (req: Request) => ({ household: householdId(req), ...shoppingState(ownerId(req), weekOf(req)) });
shoppingListRouter.get("/state", roomForState, (req, res) => {
  res.json(answer(req));
});

// POST /api/shopping-list/state?week=YYYY-MM-DD   { household: number | null, ops: Op[] }
// All of them or none. Answers with everything as it is afterwards. After a 400, or
// a 429 with `full`, sending the same again can't help. Taps can arrive long after they
// were made. If the person has moved since, they were about another household's list: 409
// with `moved`.
shoppingListRouter.post("/state", roomForState, (req, res) => {
  const week = weekOf(req);
  const error = opsError(req.body?.ops) ?? (tooOld(week) ? say("That week is too long ago to change.") : null);
  if (error) return res.status(400).json({ error });
  const { household } = req.body;
  if (household !== null && !Number.isSafeInteger(household)) return res.status(400).json({ error: "body.household must be a household's id or null" });
  if (household !== householdId(req)) return res.status(409).json({ error: say("These changes were made in another household."), moved: true });
  try {
    applyOps(ownerId(req), week, req.body.ops as Op[]);
  } catch (refused) {
    if (refused instanceof ShoppingFullError) return res.status(429).json({ error: refused.message, full: true });
    throw refused;
  }
  res.json(answer(req));
});

// GET /api/shopping-list/export?week=YYYY-MM-DD&format=txt|csv
// The realistic "export to ICA": see README for why this isn't a real ICA
// API integration (ICA has none, publicly) - this is a clean, categorized,
// downloadable list meant to be pasted into notes or worked from while
// searching item-by-item in the ICA app.
shoppingListRouter.get("/export", roomForList, (req, res) => {
  const week = weekOf(req);
  const format = req.query.format === "csv" ? "csv" : "txt";
  const planned = plannedRecipesForWeek(week, ownerId(req));
  const items = buildShoppingList(planned);

  const name = langOf(req) === "sv" ? "inkopslista" : "shopping-list";
  res.vary("Accept-Language");

  if (format === "csv") {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${name}-${week}.csv"`);
    res.send(toCsv(items, langOf(req)));
  } else {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${name}-${week}.txt"`);
    res.send(toPlainText(items, langOf(req)));
  }
});
