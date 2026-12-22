import { useState } from "react";
import { exampleRecipes, loadExampleRecipes, removeExampleRecipes } from "../exampleRecipes";
import type { Recipe } from "../types";

interface GettingStartedProps {
  /** Switches to the Recipes tab, where the import field and the form live. */
  onAddRecipe: () => void;
  onChanged: () => void;
}

/**
 * Shown on the plan tab to a signed-in user with nothing yet: an empty week,
 * and the three ways to fill it. Disappears once the first recipe exists.
 */
export function GettingStarted({ onAddRecipe, onChanged }: GettingStartedProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadExamples() {
    setError(null);
    setBusy(true);
    try {
      await loadExampleRecipes();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="getting-started" aria-labelledby="gs-heading">
      <h2 id="gs-heading">Your week is empty</h2>
      <p>Add a recipe to plan your first dinner. Pick whichever is easiest:</p>
      {error && <p className="error">{error}</p>}
      <div className="gs-actions">
        <button onClick={onAddRecipe}>Paste a recipe link</button>
        <button onClick={onAddRecipe}>Add one by hand</button>
        <button onClick={loadExamples} disabled={busy}>
          {busy ? "Adding…" : "Load 3 example recipes"}
        </button>
      </div>
      <p className="hint">
        The example recipes are plain starters you can edit or delete at any time — they are easy to remove from the
        Recipes tab.
      </p>
    </section>
  );
}

/**
 * Sits above the recipe list while the starter recipes are still there, so
 * they can be cleared in one tap.
 */
export function ExamplesBar({ recipes, onChanged }: { recipes: Recipe[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = exampleRecipes(recipes).length;
  if (count === 0) return null;

  async function remove() {
    setError(null);
    setBusy(true);
    try {
      await removeExampleRecipes(recipes);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="examples-bar">
      {error && <p className="error">{error}</p>}
      <p className="hint">
        {count} example {count === 1 ? "recipe" : "recipes"} loaded. They are ordinary recipes — edit or plan with them
        freely.
      </p>
      <button className="danger" onClick={remove} disabled={busy}>
        {busy ? "Removing…" : "Remove example recipes"}
      </button>
    </div>
  );
}
