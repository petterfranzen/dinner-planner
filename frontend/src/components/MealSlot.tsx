import { DAY_NAMES, MEAL_TYPES, type MealPlanEntry, type MealType, type Recipe } from "../types";

export interface Slot {
  day: number;
  dayName: string;
  mealType: MealType;
}

export interface SlotHandlers {
  onSetRecipe: (day: number, mealType: MealType, recipeId: number | null, servingsOverride?: number | null) => void;
  onSetServings: (day: number, mealType: MealType, servingsOverride: number) => void;
  onSetNote: (day: number, mealType: MealType, note: string) => void;
  onMoveMeal: (from: Slot, to: Slot) => void;
  /** True while a move is in flight: a second one would race the first. */
  movingMeal: boolean;
}

// Every day/meal a planned meal can be moved to, in one select.
const MOVE_TARGETS = DAY_NAMES.flatMap((dayName, day) =>
  MEAL_TYPES.map((mealType) => ({ value: `${day}:${mealType}`, label: `${dayName} ${mealType}`, day, dayName, mealType })),
);

interface Props {
  slot: Slot;
  entry?: MealPlanEntry;
  recipes: Recipe[];
  saveError: string | null;
  handlers: SlotHandlers;
  busy: boolean;
}

/** One meal slot: pick a recipe, adjust servings, jot a note. Shared by the
 *  desktop week grid and the phone's one-day-at-a-time view. */
export function MealSlot({ slot, entry, recipes, saveError, handlers, busy }: Props) {
  const { day, dayName, mealType } = slot;
  const label = `${dayName} ${mealType}`;
  return (
    <div className="week-cell">
      <select
        aria-label={`${label} recipe`}
        value={entry?.recipe_id ?? ""}
        onChange={(e) => {
          const id = e.target.value ? Number(e.target.value) : null;
          const recipe = id ? recipes.find((r) => r.id === id) : null;
          handlers.onSetRecipe(day, mealType, id, recipe?.servings ?? null);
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
          onChange={(v) => handlers.onSetServings(day, mealType, v)}
        />
      )}
      {entry?.recipe_id != null && (
        <select
          className="move-select"
          aria-label={`${label} move to`}
          value=""
          disabled={busy || handlers.movingMeal}
          onChange={(e) => {
            const target = MOVE_TARGETS.find((t) => t.value === e.target.value);
            if (target) handlers.onMoveMeal({ day, dayName, mealType }, target);
          }}
        >
          <option value="">Move to…</option>
          {MOVE_TARGETS.filter((t) => !(t.day === day && t.mealType === mealType)).map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      )}
      <input
        // Keyed on what the slot holds now, so a meal arriving here brings its
        // note into the box instead of leaving the old text on screen.
        key={`note-${entry?.recipe_id ?? "none"}-${entry?.note ?? ""}`}
        className="week-cell-note"
        aria-label={`${label} note`}
        placeholder="note (e.g. leftovers)"
        defaultValue={entry?.note ?? ""}
        onBlur={(e) => handlers.onSetNote(day, mealType, e.target.value)}
      />
      {saveError && (
        <p className="error" role="alert">
          {saveError}
        </p>
      )}
    </div>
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
