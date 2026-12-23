import { useEffect, useState } from "react";
import { api } from "../api/client";
import { addDays, formatDayLabel } from "../dateUtils";
import { DAY_NAMES, MEAL_TYPES, type MealPlanEntry, type MealType, type Recipe } from "../types";

interface Props {
  weekStart: string;
  recipes: Recipe[];
}

export function WeekPlanner({ weekStart, recipes }: Props) {
  const [entries, setEntries] = useState<MealPlanEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ day: number; mealType: MealType; message: string } | null>(null);

  useEffect(() => {
    setLoading(true);
    setSaveError(null);
    api
      .getMealPlan(weekStart)
      .then((res) => setEntries(res.entries))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [weekStart]);

  function entryFor(day: number, mealType: MealType) {
    return entries.find((e) => e.day_of_week === day && e.meal_type === mealType);
  }

  async function save(day: number, mealType: MealType, slot: Parameters<typeof api.setMealPlanSlot>[3]) {
    setSaveError(null);
    try {
      const updated = await api.setMealPlanSlot(weekStart, day, mealType, slot);
      setEntries((prev) => {
        const rest = prev.filter((e) => !(e.day_of_week === day && e.meal_type === mealType));
        return [...rest, updated];
      });
    } catch (e) {
      setSaveError({ day, mealType, message: (e as Error).message });
    }
  }

  function setRecipe(day: number, mealType: MealType, recipeId: number | null, servingsOverride: number | null = null) {
    return save(day, mealType, { recipeId, servingsOverride, note: null });
  }

  function setServings(day: number, mealType: MealType, servingsOverride: number) {
    const existing = entryFor(day, mealType);
    return save(day, mealType, {
      recipeId: existing?.recipe_id ?? null,
      servingsOverride,
      note: existing?.note ?? null,
    });
  }

  function setNote(day: number, mealType: MealType, note: string) {
    const existing = entryFor(day, mealType);
    // Leaving the field without a change saves nothing. The field drops line
    // breaks, and the server shortens an older over-long note, so writing back
    // what is shown could change what is stored.
    if (note === (existing?.note ?? "").replace(/[\r\n]/g, "")) {
      setSaveError(null);
      return;
    }
    return save(day, mealType, {
      recipeId: existing?.recipe_id ?? null,
      servingsOverride: existing?.servings_override ?? null,
      note: note || null,
    });
  }

  if (loading) return <p>Loading plan…</p>;
  if (error) return <p className="error">{error}</p>;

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
        <FragmentRow
          key={mealType}
          mealType={mealType}
          entryFor={entryFor}
          saveErrorFor={(day) =>
            saveError?.day === day && saveError.mealType === mealType ? saveError.message : null
          }
          recipes={recipes}
          onSetRecipe={setRecipe}
          onSetServings={setServings}
          onSetNote={setNote}
        />
      ))}
    </div>
  );
}

function FragmentRow({
  mealType,
  entryFor,
  saveErrorFor,
  recipes,
  onSetRecipe,
  onSetServings,
  onSetNote,
}: {
  mealType: MealType;
  entryFor: (day: number, mealType: MealType) => MealPlanEntry | undefined;
  saveErrorFor: (day: number) => string | null;
  recipes: Recipe[];
  onSetRecipe: (day: number, mealType: MealType, recipeId: number | null, servingsOverride?: number | null) => void;
  onSetServings: (day: number, mealType: MealType, servingsOverride: number) => void;
  onSetNote: (day: number, mealType: MealType, note: string) => void;
}) {
  return (
    <>
      <div className="week-grid-header meal-type-label">{mealType}</div>
      {Array.from({ length: 7 }, (_, day) => {
        const entry = entryFor(day, mealType);
        const saveError = saveErrorFor(day);
        return (
          <div className="week-cell" key={day}>
            <select
              aria-label={`${DAY_NAMES[day]} ${mealType} recipe`}
              value={entry?.recipe_id ?? ""}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : null;
                const recipe = id ? recipes.find((r) => r.id === id) : null;
                onSetRecipe(day, mealType, id, recipe?.servings ?? null);
              }}
            >
              <option value="">— none —</option>
              {recipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
            {entry?.recipe_id != null && (
              <ServingsStepper
                value={entry.servings_override ?? entry.recipe_servings ?? 1}
                onChange={(v) => onSetServings(day, mealType, v)}
              />
            )}
            <input
              className="week-cell-note"
              aria-label={`${DAY_NAMES[day]} ${mealType} note`}
              placeholder="note (e.g. leftovers)"
              defaultValue={entry?.note ?? ""}
              onBlur={(e) => onSetNote(day, mealType, e.target.value)}
            />
            {saveError && (
              <p className="error" role="alert">
                {saveError}
              </p>
            )}
          </div>
        );
      })}
    </>
  );
}

function ServingsStepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const down = () => onChange(Math.max(1, value - 1));
  const up = () => onChange(Math.min(12, value + 1));
  return (
    <div className="servings-stepper">
      <button className="servings-btn" aria-label="Fewer servings" onClick={down} disabled={value <= 1}>−</button>
      <span className="servings-value" aria-label={`${value} servings`}>{value}</span>
      <button className="servings-btn" aria-label="More servings" onClick={up} disabled={value >= 12}>+</button>
    </div>
  );
}
