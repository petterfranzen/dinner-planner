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

/** The backend keeps at most this many ingredient lines on one recipe. */
const MAX_INGREDIENTS = 100;

/** Pasted lines are read a few at a time: the proxy in front allows 20
 *  requests in flight per client, and one request per line runs past that. */
const PARSE_CHUNK = 4;

const countFilled = (rows: IngredientRow[]) =>
  rows.filter((r) => r.quantity.trim() || r.unit.trim() || r.name.trim()).length;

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
  const [paste, setPaste] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);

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

  // Read a pasted block of ingredient lines with the backend parser, so a
  // phone can take a whole recipe's worth in one paste instead of typing each
  // row. Typed rows are kept; the pasted ones are appended.
  /** The pasted lines still in the box, one per line. */
  const pastedLines = () =>
    paste
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

  /** Reads lines with the backend parser, a few at a time. */
  async function readLines(lines: string[]) {
    const parsed: Awaited<ReturnType<typeof api.parseIngredientLine>>[] = [];
    for (let i = 0; i < lines.length; i += PARSE_CHUNK) {
      const group = lines.slice(i, i + PARSE_CHUNK);
      parsed.push(...(await Promise.all(group.map((line) => api.parseIngredientLine(line)))));
    }
    return parsed;
  }

  /** What was typed, the lines just read, and a blank row to carry on with. */
  const withParsed = (parsed: Awaited<ReturnType<typeof api.parseIngredientLine>>[], base: IngredientRow[]) => {
    const kept = base.filter((r) => r.quantity.trim() || r.unit.trim() || r.name.trim());
    const added = parsed.map((p) => ({
      quantity: p.quantity === null ? "" : String(p.quantity),
      unit: p.unit ?? "",
      name: p.name,
    }));
    return [...kept, ...added, emptyRow()];
  };

  async function addPastedLines() {
    const lines = pastedLines();
    if (lines.length === 0) {
      setPasteError("Paste one ingredient per line first.");
      return;
    }
    const typed = countFilled(rows);
    if (typed + lines.length > MAX_INGREDIENTS) {
      setPasteError(`That would be ${typed + lines.length} ingredients — a recipe keeps ${MAX_INGREDIENTS}.`);
      return;
    }
    setPasteError(null);
    setParsing(true);
    try {
      const parsed = await readLines(lines);
      setRows((prev) => withParsed(parsed, prev));
      setPaste("");
    } catch (e) {
      setPasteError(e instanceof Error ? e.message : "Could not read those lines.");
    } finally {
      setParsing(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    // Lines still sitting in the paste box are read first, so Save never
    // quietly ignores what was just pasted.
    let all = rows;
    const pending = pastedLines();
    if (pending.length > 0) {
      if (countFilled(rows) + pending.length > MAX_INGREDIENTS) {
        setError(failure(`That would be ${countFilled(rows) + pending.length} ingredients — a recipe keeps ${MAX_INGREDIENTS}.`));
        return;
      }
      setParsing(true);
      try {
        all = withParsed(await readLines(pending), rows);
        setRows(all);
        setPaste("");
        setPasteError(null);
      } catch (err) {
        setError(failure(err instanceof Error ? err.message : "Could not read those lines."));
        return;
      } finally {
        setParsing(false);
      }
    }

    const ingredients = all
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

      <div className="paste-ingredients">
        <label>
          Paste ingredients (one per line)
          <textarea
            rows={3}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            // Locked while the lines are being read: nothing typed here can be
            // dropped when the box is emptied afterwards.
            disabled={parsing}
            placeholder={"2 dl mjölk\n100 g smör\n1 tsk salt"}
          />
        </label>
        <button type="button" onClick={addPastedLines} disabled={parsing}>
          {parsing ? "Reading…" : "Add lines"}
        </button>
        {pasteError && (
          <p className="error" role="alert">
            {pasteError}
          </p>
        )}
      </div>

      <label>
        Instructions
        <textarea rows={5} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </label>

      <ErrorMessage error={error} />
      <div className="recipe-form-actions">
        <button type="submit" disabled={saving || parsing}>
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
