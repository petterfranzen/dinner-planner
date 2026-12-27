import { useCallback, useEffect, useState, type ReactNode } from "react";
import { endOf } from "../kitchen/fileImport";
import { addRecipe, loadRecipes, useRecipes } from "../kitchen/recipes";
import { parseLine } from "../lib/ingredients";
import { currentTurn } from "../lib/session";
import { read } from "../lib/store";
import { Bench } from "../plate/Loose";
import { count } from "../lib/text";
import { hadAs, loadStarters, OldPage, starterPayload, startersHere, type Starter } from "../starters";
import type { Recipe } from "../types";
import { DishArt, Icon, Link } from "../ui/bits";
import { sizeOf } from "../ui/title";

const KINDS: [string, string, (starter: Starter) => boolean][] = [
  ["sweden", "Swedish", (s) => s.from === "sweden"],
  ["britain", "British", (s) => s.from === "britain"],
  ["away", "Further away", (s) => s.from === "away"],
  ["vegetarian", "Vegetarian", (s) => s.vegetarian],
];

/** Our own recipes: pick as many as you like, from any of the kinds, and add them in one go. */
export function StarterPicker({ children }: { children?: ReactNode }) {
  const recipes = useRecipes() ?? [];
  const [starters, setStarters] = useState(startersHere);
  const [failed, setFailed] = useState<"old" | "offline" | null>(null);
  const [kind, setKind] = useState("sweden");
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState<{ done: number; of: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(null);
    loadStarters().then(setStarters, (error) => setFailed(error instanceof OldPage ? "old" : "offline"));
  }, []);
  useEffect(load, [load]);

  const chosen = (starters ?? []).filter((s) => picked.includes(s.id) && !hadAs(s, recipes));

  async function add() {
    const mine = currentTurn();
    setProblem(null);
    setSaving({ done: 0, of: chosen.length });
    let stopped: string | null = null;
    for (const [done, starter] of chosen.entries()) {
      try {
        // Someone else at home may have added it meanwhile.
        if (!hadAs(starter, read<Recipe[]>("recipes", []))) await addRecipe(starterPayload(starter));
      } catch (error) {
        if (mine !== currentTurn()) return;
        stopped = endOf(error) ?? (error as Error).message;
        break;
      }
      // Another person, or another household: the rest was not picked for them.
      if (mine !== currentTurn()) return;
      setSaving({ done: done + 1, of: chosen.length });
    }
    await loadRecipes().catch(() => {});
    setSaving(null);
    setProblem(stopped);
    if (!stopped) setPicked([]);
  }

  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));

  return (
    <>
      <div className="starter-kinds filters" role="group" aria-label="Show">
        {KINDS.map(([id, label]) => (
          <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>
            {label}
          </button>
        ))}
      </div>
      {failed ? (
        <div className="starters-missing" role="alert">
          <p>{failed === "old" ? "The app has been updated since you opened it. Reload the page to see the starter recipes." : "The starter recipes couldn’t be loaded. Check the connection and try again."}</p>
          <button className="btn soft" onClick={failed === "old" ? () => location.reload() : load}>
            {failed === "old" ? "Reload" : "Try again"}
          </button>
        </div>
      ) : !starters ? (
        <p className="starters-missing quiet" role="status">
          Loading the starter recipes…
        </p>
      ) : (
        <ul className="menu starters">
          {starters.filter(KINDS.find(([id]) => id === kind)![2]).map((starter) => (
            <Choice key={starter.id} starter={starter} have={!!hadAs(starter, recipes)} picked={picked.includes(starter.id)} busy={saving !== null} onToggle={() => toggle(starter.id)} />
          ))}
        </ul>
      )}
      <Bench from={2} />
      <div className="welcome-foot">
        {problem && (
          <p className="error" role="alert">
            {problem} {chosen.length > 0 && `${count(chosen.length, "recipe")} left to add.`}
          </p>
        )}
        {saving || chosen.length > 0 ? (
          <button className="btn" disabled={saving !== null} onClick={() => void add()}>
            {saving ? `Adding ${Math.min(saving.done + 1, saving.of)} of ${saving.of}…` : `Add ${count(chosen.length, "recipe")}`}
          </button>
        ) : (
          children
        )}
      </div>
    </>
  );
}

function Choice({ starter, have, picked, busy, onToggle }: { starter: Starter; have: boolean; picked: boolean; busy: boolean; onToggle: () => void }) {
  const on = have || picked;
  return (
    <li data-added={on || undefined}>
      <button disabled={have || busy} aria-pressed={on} onClick={onToggle}>
        <DishArt dish={{ title: starter.title, foods: starter.ingredients.map((line) => parseLine(line).name) }} />
        <strong lang="sv" data-size={sizeOf(starter.title)}>
          {starter.title}
        </strong>
        <small>
          {starter.minutes} min{starter.vegetarian && ", vegetarian"}
        </small>
        {have && <small>In your recipes</small>}
        <span className="tick">
          <Icon name={on ? "check" : "plus"} size={18} />
        </span>
      </button>
    </li>
  );
}

/** The same picker on a page of its own, for a kitchen that has started already. */
export function StartersScreen() {
  const have = useRecipes()?.length ?? 0;
  return (
    <main className="ours">
      <header className="page-head">
        <h1>Starter recipes</h1>
        <p className="lead">Tap the ones you&rsquo;d eat, then add them all at once. After that they are yours to change.</p>
      </header>
      <StarterPicker>
        {have > 0 && (
          <Link className="btn soft" to="/recipes">
            See your recipes
          </Link>
        )}
      </StarterPicker>
    </main>
  );
}
