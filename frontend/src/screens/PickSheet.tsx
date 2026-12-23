import { useState } from "react";
import { dayAndMonth, dayName } from "../dateUtils";
import { EATING_OUT, LEFTOVERS, setDinner, type Slot } from "../kitchen/plan";
import { useKitchen, type DayView } from "../kitchen/useKitchen";
import { ideasFor } from "../lib/ideas";
import { findRecipes } from "../lib/search";
import { cap, langOf } from "../lib/text";
import { DishArt, Icon, Link, Sheet } from "../ui/bits";

interface Props {
  week: string;
  view: DayView;
  days: DayView[];
  onClose: () => void;
}

/** Picks what a day has: a recipe, leftovers, a meal out, or a few words. */
export function PickSheet({ week, view, days, onClose }: Props) {
  const kitchen = useKitchen();
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<null | "leftovers" | "out" | "note">(null);
  const [words, setWords] = useState("");
  const day = dayName(view.iso);
  const recipes = kitchen.recipes ?? [];
  const taken = days.flatMap((d) => (d.dinner.kind === "recipe" ? [d.dinner.id] : []));
  const cooked = days.filter((d) => d.dinner.kind === "recipe" && d.day < view.day);

  const choose = (slot: Slot, said: string) => {
    onClose();
    void setDinner(week, view.day, slot, said);
  };
  const note = (text: string, said: string) => choose({ recipeId: null, servingsOverride: null, note: text }, said);

  const found = query.trim()
    ? findRecipes(query, recipes, kitchen.details).map(({ recipe, reason }) => ({ recipe, reason }))
    : ideasFor(view.day, { ...kitchen, recipes }, [], [], 0).map((idea) => (taken.includes(idea.recipe.id) ? { ...idea, reason: "Already on this week" } : idea));
  const sorted = query.trim() ? found : [...found.filter((f) => !taken.includes(f.recipe.id)), ...found.filter((f) => taken.includes(f.recipe.id))];

  return (
    <Sheet label={`Dinner on ${day}`} onClose={onClose} wide>
      <header className="sheet-head">
        <p className="quiet">{cap(day)} {dayAndMonth(view.iso)}</p>
        <h2>What&rsquo;s for dinner?</h2>
      </header>

      <div className="shortcuts">
        <button aria-pressed={asking === "leftovers"} onClick={() => setAsking(asking === "leftovers" ? null : "leftovers")}>
          <Icon name="leftovers" /> Leftovers
        </button>
        <button aria-pressed={asking === "out"} onClick={() => setAsking(asking === "out" ? null : "out")}>
          <Icon name="out" /> Eating out
        </button>
        <button aria-pressed={asking === "note"} onClick={() => setAsking(asking === "note" ? null : "note")}>
          <Icon name="note" /> A note
        </button>
      </div>

      {asking === "leftovers" && (
        <div className="asking">
          {cooked.map((d) => (
            <button className="btn soft" key={d.day} lang={langOf(d.title)} onClick={() => note(`${LEFTOVERS}: ${d.title}`, `${day} has leftovers. Remember to cook extra.`)}>
              {d.title}
            </button>
          ))}
          <button className="btn soft" onClick={() => note(LEFTOVERS, `${day} has leftovers.`)}>
            Whatever is left
          </button>
        </div>
      )}
      {(asking === "out" || asking === "note") && (
        <form
          className="asking"
          onSubmit={(event) => {
            event.preventDefault();
            const text = words.trim();
            if (asking === "out") note(text ? `${EATING_OUT}: ${text}` : EATING_OUT, `Eating out on ${day}.`);
            else if (text) note(text, `Noted for ${day}.`);
          }}
        >
          <input
            autoFocus
            aria-label={asking === "out" ? "Where, if you know" : "Note"}
            placeholder={asking === "out" ? "Where? You can leave this empty" : "Soup from the freezer"}
            maxLength={200}
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
          <button className="btn">Save</button>
        </form>
      )}

      <label className="search">
        <Icon name="search" size={20} />
        <input type="search" aria-label="Search your recipes" placeholder="Search, or say what you have: lax, citron" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>

      <ul className="picks">
        {sorted.map(({ recipe, reason }) => {
          const dish = kitchen.dish(recipe);
          return (
            <li key={recipe.id}>
              <button onClick={() => choose({ recipeId: recipe.id, servingsOverride: null, note: null }, `${recipe.title} is on for ${day}.`)}>
                <DishArt dish={dish} photoOf={recipe.id} />
                <span>
                  <strong lang={langOf(recipe.title)}>{recipe.title}</strong>
                  <small>{reason}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {recipes.length > 0 && sorted.length === 0 && <p className="quiet none">None of your recipes match that.</p>}
      {recipes.length === 0 && (
        <p className="quiet none">
          No recipes yet. <Link to="/add">Add one</Link>
        </p>
      )}
    </Sheet>
  );
}
