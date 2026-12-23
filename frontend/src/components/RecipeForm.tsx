import { useEffect, useState } from "react";
import { api } from "../api/client";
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
function rowsFrom(recipe: RecipeWithIngredients): IngredientRow[] {
  const rows = recipe.ingredients.map((ing) => ({
    quantity: ing.quantity === null ? "" : String(ing.quantity),
    unit: ing.unit ?? "",
    name: ing.name,
  }));
  return rows.length >= 3 ? rows : [...rows, ...Array.from({ length: 3 - rows.length }, emptyRow)];
}

interface Props {
  onSaved: () => void;
  /** The recipe to edit, or null/absent to add a new one. */
  editing?: RecipeWithIngredients | null;
  onCancel?: () => void;
}

export function RecipeForm({ onSaved, editing = null, onCancel }: Props) {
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

  // Pre-fill from the recipe being edited, and clear the form when editing stops.
  useEffect(() => {
    setError(null);
    if (!editing) {
      blank();
      return;
    }
    setTitle(editing.title);
    setServings(editing.servings);
    setInstructions(editing.instructions);
    setRows(rowsFrom(editing));
  }, [editing]);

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
    <form className="recipe-form" onSubmit={submit}>
      <h3>{editing ? "Edit recipe" : "Add a recipe manually"}</h3>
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
        {editing && (
          <button type="button" className="link-button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
