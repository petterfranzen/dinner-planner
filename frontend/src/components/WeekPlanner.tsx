import { Fragment, useEffect, useState } from "react";
import { api } from "../api/client";
import { addDays, formatDayLabel } from "../dateUtils";
import { DAY_NAMES, MEAL_TYPES, type MealPlanEntry, type MealType, type Recipe } from "../types";
import { MealSlot, type Slot, type SlotHandlers } from "./MealSlot";

interface Props {
  weekStart: string;
  recipes: Recipe[];
}

/** Below this width the week grid cannot fit, so a phone shows one day at a
 *  time with its meals stacked - the day and meal in hand stay visible. */
const NARROW = "(max-width: 700px)";

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

export function WeekPlanner({ weekStart, recipes }: Props) {
  const [entries, setEntries] = useState<MealPlanEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ day: number; mealType: MealType; message: string } | null>(null);
  const [day, setDay] = useState(0);
  const narrow = useNarrow();

  useEffect(() => {
    setLoading(true);
    setSaveError(null);
    api
      .getMealPlan(weekStart)
      .then((res) => setEntries(res.entries))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [weekStart]);

  function entryFor(dayIndex: number, mealType: MealType) {
    return entries.find((e) => e.day_of_week === dayIndex && e.meal_type === mealType);
  }

  async function save(dayIndex: number, mealType: MealType, slot: Parameters<typeof api.setMealPlanSlot>[3]) {
    setSaveError(null);
    try {
      const updated = await api.setMealPlanSlot(weekStart, dayIndex, mealType, slot);
      setEntries((prev) => {
        const rest = prev.filter((e) => !(e.day_of_week === dayIndex && e.meal_type === mealType));
        return [...rest, updated];
      });
      return true;
    } catch (e) {
      setSaveError({ day: dayIndex, mealType, message: (e as Error).message });
      return false;
    }
  }

  function setRecipe(dayIndex: number, mealType: MealType, recipeId: number | null, servingsOverride: number | null = null) {
    return save(dayIndex, mealType, { recipeId, servingsOverride, note: null });
  }

  function setServings(dayIndex: number, mealType: MealType, servingsOverride: number) {
    const existing = entryFor(dayIndex, mealType);
    return save(dayIndex, mealType, {
      recipeId: existing?.recipe_id ?? null,
      servingsOverride,
      note: existing?.note ?? null,
    });
  }

  function setNote(dayIndex: number, mealType: MealType, note: string) {
    const existing = entryFor(dayIndex, mealType);
    // Leaving the field without a change saves nothing. The field drops line
    // breaks, and the server shortens an older over-long note, so writing back
    // what is shown could change what is stored.
    if (note === (existing?.note ?? "").replace(/[\r\n]/g, "")) {
      setSaveError(null);
      return;
    }
    return save(dayIndex, mealType, {
      recipeId: existing?.recipe_id ?? null,
      servingsOverride: existing?.servings_override ?? null,
      note: note || null,
    });
  }

  // Move a filled slot to another day/meal in one step, swapping places when
  // the target is already taken. Two slot writes, the same call the slot's own
  // select makes.
  async function moveMeal(from: Slot, to: Slot) {
    if (from.day === to.day && from.mealType === to.mealType) return;
    const source = entryFor(from.day, from.mealType);
    if (!source?.recipe_id) return;
    const target = entryFor(to.day, to.mealType);
    const putTo = (slot: Slot, entry?: MealPlanEntry) =>
      save(slot.day, slot.mealType, {
        recipeId: entry?.recipe_id ?? null,
        servingsOverride: entry?.servings_override ?? null,
        note: entry?.note ?? null,
      });
    // Only write back to the source once the target actually took the meal,
    // so a failed write never loses it. The whole entry is swapped, so a
    // note on the target comes back with the other meal.
    if (!(await putTo(to, source))) return;
    await putTo(from, target);
  }

  if (loading) return <p>Loading plan…</p>;
  if (error) return <p className="error">{error}</p>;

  const saveErrorFor = (dayIndex: number, mealType: MealType) =>
    saveError?.day === dayIndex && saveError.mealType === mealType ? saveError.message : null;
  const handlers: SlotHandlers = { onSetRecipe: setRecipe, onSetServings: setServings, onSetNote: setNote, onMoveMeal: moveMeal };
  const shared = { weekStart, entryFor, saveErrorFor, recipes, handlers };

  return narrow ? (
    <DayPlan {...shared} day={day} onSelectDay={setDay} />
  ) : (
    <WeekGrid {...shared} />
  );
}

type EntryFor = (day: number, mealType: MealType) => MealPlanEntry | undefined;
type SaveErrorFor = (day: number, mealType: MealType) => string | null;

interface LayoutProps {
  weekStart: string;
  entryFor: EntryFor;
  saveErrorFor: SaveErrorFor;
  recipes: Recipe[];
  handlers: SlotHandlers;
}

function WeekGrid({ weekStart, entryFor, saveErrorFor, recipes, handlers }: LayoutProps) {
  return (
    <div className="week-grid">
      <div className="week-grid-header week-grid-corner" />
      {DAY_NAMES.map((name, i) => (
        <div className="week-grid-header" key={name}>
          <div>{name}</div>
          <div className="week-grid-date">{formatDayLabel(addDays(weekStart, i))}</div>
        </div>
      ))}

      {MEAL_TYPES.map((mealType) => (
        <Fragment key={mealType}>
          <div className="week-grid-header meal-type-label">{mealType}</div>
          {Array.from({ length: 7 }, (_, day) => (
            <MealSlot
              key={day}
              slot={{ day, dayName: DAY_NAMES[day], mealType }}
              entry={entryFor(day, mealType)}
              recipes={recipes}
              saveError={saveErrorFor(day, mealType)}
              handlers={handlers}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

function DayPlan({ weekStart, day, onSelectDay, entryFor, saveErrorFor, recipes, handlers }: LayoutProps & { day: number; onSelectDay: (day: number) => void }) {
  return (
    <div className="day-plan">
      <div className="day-tabs" role="group" aria-label="Day">
        {DAY_NAMES.map((name, i) => (
          <button
            key={name}
            className={i === day ? "day-tab active" : "day-tab"}
            aria-pressed={i === day}
            onClick={() => onSelectDay(i)}
          >
            {name}
          </button>
        ))}
      </div>
      <h3 className="day-plan-heading">
        {DAY_NAMES[day]} <span className="day-plan-date">{formatDayLabel(addDays(weekStart, day))}</span>
      </h3>
      {MEAL_TYPES.map((mealType) => (
        <div className="day-plan-row" key={mealType}>
          <div className="day-plan-label">{mealType}</div>
          <MealSlot
            slot={{ day, dayName: DAY_NAMES[day], mealType }}
            entry={entryFor(day, mealType)}
            recipes={recipes}
            saveError={saveErrorFor(day, mealType)}
            handlers={handlers}
          />
        </div>
      ))}
    </div>
  );
}
