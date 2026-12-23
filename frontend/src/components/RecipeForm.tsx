import { useEffect, useRef, useState } from "react";
import { api, type RecipeDraft } from "../api/client";
import { ErrorMessage, failure, type Failure } from "./ErrorMessage";
import type { RecipeWithIngredients } from "../types";

interface IngredientRow {
  quantity: string;
  unit: string;
  name: string;
}

const emptyRow = (): IngredientRow => ({ quantity: "", unit: "", name: "" });

const blankRows = (): IngredientRow[] => [emptyRow(), emptyRow(), emptyRow()];

/** The form's rows for a recipe being edited, padded so there are always a few
 *  blank lines to type into. */
function rowsFrom(recipe: Pick<RecipeDraft, "ingredients">): IngredientRow[] {
  const rows = recipe.ingredients.map((ing) => ({
    quantity: ing.quantity === null ? "" : String(Math.round(ing.quantity * 1000) / 1000), // 1/3 is 0.333
    unit: ing.unit ?? "",
    name: ing.name,
  }));
  return rows.length >= 3 ? rows : [...rows, ...Array.from({ length: 3 - rows.length }, emptyRow)];
}

interface Props {
  onSaved: () => void;
  /** The recipe to edit, or null/absent to add a new one. */
  editing?: RecipeWithIngredients | null;
  /** A recipe read from pasted text, for the user to check and save as a new one. */
  draft?: RecipeDraft | null;
  /** Called when the user types in the form. */
  onTyped?: () => void;
  onCancel?: () => void;
}

export function RecipeForm({ onSaved, editing = null, draft = null, onTyped, onCancel }: Props) {
  const [title, setTitle] = useState("");
  const [servings, setServings] = useState(4);
  const [instructions, setInstructions] = useState("");
  const [rows, setRows] = useState<IngredientRow[]>(blankRows());
  const [error, setError] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);

  const blank = () => {
    setTitle("");
    setServings(4);
    setInstructions("");
    setRows(blankRows());
  };

  // Pre-fill from the recipe being edited or checked, and clear the form when that stops.
  useEffect(() => {
    setError(null);
    const recipe = editing ?? draft;
    if (!recipe) {
      blank();
      return;
    }
    setTitle(recipe.title);
    setServings(recipe.servings ?? 4);
    setInstructions(recipe.instructions);
    setRows(rowsFrom(recipe));
  }, [editing, draft]);

  const headingRef = useRef<HTMLHeadingElement>(null);
  // On a phone the form is below the box the draft was pasted in.
  useEffect(() => {
    if (!draft) return;
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: "start" });
  }, [draft]);

  function updateRow(index: number, field: keyof IngredientRow, value: string) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [field]: value } : r)));
  }

  function addRow() {
    setRows((prev) => [...prev, emptyRow()]);
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const ingredients = rows
      .filter((r) => r.name.trim())
      .map((r) => ({
        quantity: r.quantity.trim() ? Number(r.quantity.trim().replace(",", ".")) : null,
        unit: r.unit.trim() || null,
        name: r.name.trim(),
      }));

    if (!title.trim() || ingredients.length === 0) {
      setError(failure("Give the recipe a title and at least one ingredient."));
      return;
    }

    setSaving(true);
    const payload = { title: title.trim(), servings, instructions, ingredients };
    try {
      if (editing) {
        await api.updateRecipe(editing.id, payload);
      } else {
        await api.createRecipe(payload);
        blank();
      }
      onSaved();
    } catch (e) {
      setError(failure(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="recipe-form" onSubmit={submit} onChange={onTyped}>
      <h3 ref={headingRef} tabIndex={-1}>
        {editing ? "Edit recipe" : draft ? "Check the recipe" : "Add a recipe manually"}
      </h3>
      {!editing && draft && <DraftNote draft={draft} />}
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <label>
        Servings
        <input
          type="number"
          min={1}
          value={servings}
          onChange={(e) => setServings(Number(e.target.value) || 1)}
        />
      </label>

      <h4>Ingredients</h4>
      {rows.map((row, i) => (
        <div className="ingredient-row" key={i}>
          <input
            aria-label={`Quantity, ingredient ${i + 1}`}
            placeholder="qty"
            className="ingredient-qty"
            value={row.quantity}
            onChange={(e) => updateRow(i, "quantity", e.target.value)}
          />
          <input
            aria-label={`Unit, ingredient ${i + 1}`}
            placeholder="unit"
            className="ingredient-unit"
            value={row.unit}
            onChange={(e) => updateRow(i, "unit", e.target.value)}
          />
          <input
            aria-label={`Name, ingredient ${i + 1}`}
            placeholder="ingredient name"
            className="ingredient-name"
            value={row.name}
            onChange={(e) => updateRow(i, "name", e.target.value)}
          />
          <button
            type="button"
            aria-label={`Remove ingredient ${i + 1}`}
            className="link-button"
            onClick={() => removeRow(i)}
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      ))}
      <button type="button" onClick={addRow}>
        + add ingredient
      </button>

      <label>
        Instructions
        <textarea rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </label>

      <ErrorMessage error={error} />
      <div className="recipe-form-actions">
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : editing ? "Save changes" : "Save recipe"}
        </button>
        {(editing || draft) && (
          <button type="button" className="link-button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** What the user should look at before saving a draft. */
function DraftNote({ draft }: { draft: RecipeDraft }) {
  const { title, servings, instructions, shortenedIngredients, leftOut } = draft;
  const checks = [
    !title && "Fill in the title: it wasn't clear from the text.",
    servings === null && "Set the servings: the text didn't say, so it is 4 for now.",
    !instructions && "No method was found.",
    shortenedIngredients > 0 && "A long ingredient line was shortened.",
    leftOut.length > 0 && `Left out of the ingredients: ${leftOut.join(", ")}.`,
  ].filter((check): check is string => Boolean(check));
  return (
    <div className="draft-note">
      <p>This is not saved yet. Compare it with the page, correct what is wrong, then save.</p>
      {checks.length > 0 && (
        <ul>
          {checks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
