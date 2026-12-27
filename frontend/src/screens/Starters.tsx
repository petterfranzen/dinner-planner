import { useCallback, useEffect, useState, type ReactNode } from "react";
import { currentLang, useLang, useTexts, type Say } from "../i18n";
import { endOf } from "../kitchen/fileImport";
import { addRecipe, loadRecipes, useRecipes } from "../kitchen/recipes";
import { parseLine } from "../lib/ingredients";
import { currentTurn } from "../lib/session";
import { read } from "../lib/store";
import { Bench } from "../plate/Loose";
import { hadAs, loadStarters, OldPage, starterPayload, startersHere, type Starter } from "../starters";
import type { Recipe } from "../types";
import { DishArt, Icon, Link } from "../ui/bits";
import { sizeOf } from "../ui/title";

const KINDS = ["sweden", "britain", "away", "vegetarian"] as const;
type Kind = (typeof KINDS)[number];
const isOf = (kind: Kind) => (starter: Starter) => (kind === "vegetarian" ? starter.vegetarian : starter.from === kind);

/** Our own recipes: pick as many as you like, from any of the kinds, and add them in one go. */
export function StarterPicker({ children }: { children?: ReactNode }) {
  const t = useTexts();
  const recipes = useRecipes() ?? [];
  const [starters, setStarters] = useState(startersHere);
  const [failed, setFailed] = useState<"old" | "offline" | null>(null);
  const [kind, setKind] = useState<Kind>("sweden");
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState<{ done: number; of: number } | null>(null);
  const [problem, setProblem] = useState<Say | null>(null);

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
    let stopped: Say | null = null;
    for (const [done, starter] of chosen.entries()) {
      try {
        // Someone else at home may have added it meanwhile.
        if (!hadAs(starter, read<Recipe[]>("recipes", []))) await addRecipe(starterPayload(starter, currentLang()));
      } catch (error) {
        if (mine !== currentTurn()) return;
        stopped = endOf(error) ?? (() => (error as Error).message);
        break;
      }
      // Another person, or another household: the rest was not picked for them.
      if (mine !== currentTurn()) return;
      setSaving({ done: done + 1, of: chosen.length });
    }
    await loadRecipes().catch(() => {});
    setSaving(null);
    setProblem(() => stopped);
    if (!stopped) setPicked([]);
  }

  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));

  return (
    <>
      <div className="starter-kinds filters" role="group" aria-label={t.recipes.show}>
        {KINDS.map((id) => (
          <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>
            {t.starters.kinds[id]}
          </button>
        ))}
      </div>
      {failed ? (
        <div className="starters-missing" role="alert">
          <p>{failed === "old" ? t.starters.oldPage : t.starters.failed}</p>
          <button className="btn soft" onClick={failed === "old" ? () => location.reload() : load}>
            {failed === "old" ? t.starters.reload : t.common.tryAgain}
          </button>
        </div>
      ) : !starters ? (
        <p className="starters-missing quiet" role="status">
          {t.starters.loading}
        </p>
      ) : (
        <ul className="menu starters">
          {starters.filter(isOf(kind)).map((starter) => (
            <Choice key={starter.id} starter={starter} have={!!hadAs(starter, recipes)} picked={picked.includes(starter.id)} busy={saving !== null} onToggle={() => toggle(starter.id)} />
          ))}
        </ul>
      )}
      <Bench from={2} />
      <div className="welcome-foot">
        {problem && (
          <p className="error" role="alert">
            {problem(t)} {chosen.length > 0 && t.starters.left(chosen.length)}
          </p>
        )}
        {saving || chosen.length > 0 ? (
          <button className="btn" disabled={saving !== null} onClick={() => void add()}>
            {saving ? t.starters.adding(Math.min(saving.done + 1, saving.of), saving.of) : t.starters.add(chosen.length)}
          </button>
        ) : (
          children
        )}
      </div>
    </>
  );
}

function Choice({ starter, have, picked, busy, onToggle }: { starter: Starter; have: boolean; picked: boolean; busy: boolean; onToggle: () => void }) {
  const t = useTexts();
  const lang = useLang();
  const { title, ingredients } = starter[lang];
  const on = have || picked;
  return (
    <li data-added={on || undefined}>
      <button disabled={have || busy} aria-pressed={on} onClick={onToggle}>
        <DishArt dish={{ title, foods: ingredients.map((line) => parseLine(line).name) }} />
        <strong lang={lang} data-size={sizeOf(title)}>
          {title}
        </strong>
        <small>
          {t.starters.facts(starter.minutes, starter.vegetarian)}
        </small>
        {have && <small>{t.file.isIn}</small>}
        <span className="tick">
          <Icon name={on ? "check" : "plus"} size={18} />
        </span>
      </button>
    </li>
  );
}

/** The same picker on a page of its own, for a kitchen that has started already. */
export function StartersScreen() {
  const t = useTexts();
  const have = useRecipes()?.length ?? 0;
  return (
    <main className="ours">
      <header className="page-head">
        <h1>{t.starters.title}</h1>
        <p className="lead">{t.starters.lead}</p>
      </header>
      <StarterPicker>
        {have > 0 && (
          <Link className="btn soft" to="/recipes">
            {t.file.seeRecipes}
          </Link>
        )}
      </StarterPicker>
    </main>
  );
}
