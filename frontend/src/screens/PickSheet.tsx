import { useState } from "react";
import { dayAndMonth, dayName } from "../dateUtils";
import { useTexts } from "../i18n";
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
  const t = useTexts();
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
    : ideasFor(view.day, { ...kitchen, recipes }, [], [], 0).map((idea) => (taken.includes(idea.recipe.id) ? { ...idea, reason: t.pick.already } : idea));
  const sorted = query.trim() ? found : [...found.filter((f) => !taken.includes(f.recipe.id)), ...found.filter((f) => taken.includes(f.recipe.id))];

  return (
    <Sheet label={t.pick.label(day)} onClose={onClose} wide>
      <header className="sheet-head">
        <p className="quiet">{cap(day)} {dayAndMonth(view.iso)}</p>
        <h2>{t.pick.title}</h2>
      </header>

      <div className="shortcuts">
        <button aria-pressed={asking === "leftovers"} onClick={() => setAsking(asking === "leftovers" ? null : "leftovers")}>
          <Icon name="leftovers" /> {t.week.leftovers}
        </button>
        <button aria-pressed={asking === "out"} onClick={() => setAsking(asking === "out" ? null : "out")}>
          <Icon name="out" /> {t.week.out}
        </button>
        <button aria-pressed={asking === "note"} onClick={() => setAsking(asking === "note" ? null : "note")}>
          <Icon name="note" /> {t.pick.note}
        </button>
      </div>

      {asking === "leftovers" && (
        <div className="asking">
          {cooked.map((d) => (
            <button className="btn soft" key={d.day} lang={d.lang} onClick={() => note(`${LEFTOVERS}: ${d.title}`, t.pick.cookExtra(day))}>
              {d.title}
            </button>
          ))}
          <button className="btn soft" onClick={() => note(LEFTOVERS, t.pick.hasLeftovers(day))}>
            {t.pick.whatever}
          </button>
        </div>
      )}
      {(asking === "out" || asking === "note") && (
        <form
          className="asking"
          onSubmit={(event) => {
            event.preventDefault();
            const text = words.trim();
            if (asking === "out") note(text ? `${EATING_OUT}: ${text}` : EATING_OUT, t.pick.eatingOut(day));
            else if (text) note(text, t.pick.noted(day));
          }}
        >
          <input
            autoFocus
            aria-label={asking === "out" ? t.pick.where : t.pick.noteLabel}
            placeholder={asking === "out" ? t.pick.whereHint : t.pick.noteHint}
            maxLength={200}
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
          <button className="btn">{t.pick.save}</button>
        </form>
      )}

      <label className="search">
        <Icon name="search" size={20} />
        <input type="search" aria-label={t.pick.search} placeholder={t.pick.searchHint} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>

      <ul className="picks">
        {sorted.map(({ recipe, reason }) => {
          const dish = kitchen.dish(recipe);
          return (
            <li key={recipe.id}>
              <button onClick={() => choose({ recipeId: recipe.id, servingsOverride: null, note: null }, t.week.isOn(recipe.title, day))}>
                <DishArt dish={dish} />
                <span>
                  <strong lang={langOf(recipe.title)}>{recipe.title}</strong>
                  <small>{reason}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {recipes.length > 0 && sorted.length === 0 && <p className="quiet none">{t.pick.noMatch}</p>}
      {recipes.length === 0 && (
        <p className="quiet none">
          {t.pick.noRecipes} <Link to="/add">{t.pick.addOne}</Link>
        </p>
      )}
    </Sheet>
  );
}
