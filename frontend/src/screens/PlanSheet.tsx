import { useState } from "react";
import { dayName } from "../dateUtils";
import { useTexts } from "../i18n";
import { setDinners, type Slot } from "../kitchen/plan";
import { useKitchen, type DayView } from "../kitchen/useKitchen";
import { ideasFor, type Idea } from "../lib/ideas";
import { cap, langOf } from "../lib/text";
import { DishArt, Icon, Link, Sheet } from "../ui/bits";

interface Props {
  week: string;
  days: DayView[];
  from: number;
  onClose: () => void;
}

/** Fills the free days with the person's own recipes: shuffle what doesn't appeal, leave out a day, and take the rest. */
export function PlanSheet({ week, days, from, onClose }: Props) {
  const t = useTexts();
  const kitchen = useKitchen();
  const recipes = kitchen.recipes ?? [];
  const free = days.filter((d) => d.day >= from && d.dinner.kind === "none");
  const [rounds, setRounds] = useState<Record<number, number>>({});
  const [skipped, setSkipped] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const chosen: Record<number, Idea> = {};
  const used = days.flatMap((d) => (d.dinner.kind === "recipe" ? [d.dinner.id] : []));
  for (const d of free) {
    const nearby = [d.day - 1, d.day + 1].flatMap((n) => days[n]?.recipeId ?? chosen[n]?.recipe.id ?? []);
    const idea = ideasFor(d.day, { ...kitchen, recipes }, used, nearby, rounds[d.day] ?? 0)[0];
    if (!idea) continue;
    chosen[d.day] = idea;
    used.push(idea.recipe.id);
  }
  const taking = free.filter((d) => chosen[d.day] && !skipped.includes(d.day));

  async function take() {
    setSaving(true);
    const picked = taking.map((d): [number, Slot] => [d.day, { recipeId: chosen[d.day].recipe.id, servingsOverride: null, note: null }]);
    await setDinners(week, picked, t.ideas.planned(picked.length), true);
    onClose();
  }

  return (
    <Sheet label={t.ideas.label} onClose={onClose} wide>
      <header className="sheet-head">
        <h2>{t.ideas.title}</h2>
        <p className="quiet">{t.ideas.lead}</p>
      </header>
      {recipes.length === 0 ? (
        <p className="none">
          {t.ideas.empty} <Link to="/add">{t.ideas.addFirst}</Link>
        </p>
      ) : (
        <ul className="ideas">
          {free.map((d) => {
            const idea = chosen[d.day];
            if (!idea) return null;
            const dish = kitchen.dish(idea.recipe);
            const off = skipped.includes(d.day);
            return (
              <li key={d.day} data-skipped={off || undefined}>
                <DishArt dish={dish} />
                <div>
                  <p className="idea-day">{cap(dayName(d.iso))}</p>
                  <h3 lang={langOf(idea.recipe.title)}>{idea.recipe.title}</h3>
                  <p className="facts">{idea.reason}</p>
                </div>
                <button className="round" aria-label={t.week.another(dayName(d.iso))} disabled={off} onClick={() => setRounds((r) => ({ ...r, [d.day]: (r[d.day] ?? 0) + 1 }))}>
                  <Icon name="shuffle" size={20} />
                </button>
                <button
                  className="round"
                  aria-label={off ? t.ideas.after(dayName(d.iso)) : t.ideas.leave(dayName(d.iso))}
                  onClick={() => setSkipped((s) => (off ? s.filter((x) => x !== d.day) : [...s, d.day]))}
                >
                  <Icon name={off ? "plus" : "close"} size={20} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {recipes.length > 0 && Object.keys(chosen).length < free.length && (
        <p className="none quiet">
          {t.ideas.all(free.length - Object.keys(chosen).length)} <Link to="/add">{t.ideas.addMore}</Link>
        </p>
      )}
      {recipes.length > 0 && (
        <div className="sheet-foot">
          <button className="btn wide-btn" disabled={saving || taking.length === 0} onClick={take}>
            {taking.length === 0 ? t.ideas.none : t.ideas.put(taking.length)}
          </button>
        </div>
      )}
    </Sheet>
  );
}
