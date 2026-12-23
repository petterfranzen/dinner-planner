import { useState } from "react";
import { dayName } from "../dateUtils";
import { setDinner } from "../kitchen/plan";
import { useKitchen, type DayView } from "../kitchen/useKitchen";
import { ideasFor, type Idea } from "../lib/ideas";
import { count, langOf } from "../lib/text";
import { DishArt, Icon, Link, Sheet } from "../ui/bits";
import { toast } from "../ui/toast";

interface Props {
  week: string;
  days: DayView[];
  from: number;
  onClose: () => void;
}

/** Fills the free days with the person's own recipes: shuffle what doesn't appeal, leave out a day, and take the rest. */
export function PlanSheet({ week, days, from, onClose }: Props) {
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
    let saved = 0;
    for (const d of taking) {
      if (await setDinner(week, d.day, { recipeId: chosen[d.day].recipe.id, servingsOverride: null, note: null })) saved++;
      else break;
    }
    onClose();
    if (saved === taking.length) {
      toast(`${count(saved, "dinner")} planned.`, {
        label: "Undo",
        run: () => void Promise.all(taking.map((d) => setDinner(week, d.day, null))),
      });
    }
  }

  return (
    <Sheet label="Ideas for the free days" onClose={onClose} wide>
      <header className="sheet-head">
        <h2>How about this?</h2>
        <p className="quiet">From your own recipes: what you haven&rsquo;t had lately, what you have at home, and quick things on weekdays.</p>
      </header>
      {recipes.length === 0 ? (
        <p className="none">
          Ideas come from your own recipes. <Link to="/add">Add a few first</Link>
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
                <DishArt dish={dish} photoOf={idea.recipe.id} />
                <div>
                  <p className="idea-day">{dayName(d.iso)}</p>
                  <h3 lang={langOf(idea.recipe.title)}>{idea.recipe.title}</h3>
                  <p className="facts">{idea.reason}</p>
                </div>
                <button className="round" aria-label={`Another idea for ${dayName(d.iso)}`} disabled={off} onClick={() => setRounds((r) => ({ ...r, [d.day]: (r[d.day] ?? 0) + 1 }))}>
                  <Icon name="shuffle" size={20} />
                </button>
                <button
                  className="round"
                  aria-label={off ? `Plan ${dayName(d.iso)} after all` : `Leave ${dayName(d.iso)} free`}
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
          That is every recipe you have, so {count(free.length - Object.keys(chosen).length, "day")} {free.length - Object.keys(chosen).length === 1 ? "stays" : "stay"} free. <Link to="/add">Add more</Link>
        </p>
      )}
      {recipes.length > 0 && (
        <div className="sheet-foot">
          <button className="btn wide-btn" disabled={saving || taking.length === 0} onClick={take}>
            {taking.length === 0 ? "Nothing chosen" : `Put ${taking.length === 1 ? "it" : `these ${taking.length}`} in the week`}
          </button>
        </div>
      )}
    </Sheet>
  );
}
