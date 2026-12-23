import { useState } from "react";
import { api } from "../api/client";
import { ErrorMessage, failure, type Failure } from "./ErrorMessage";

interface Props {
  onImported: () => void;
}

/** Tells the user when long ingredient lines were cut, or nothing. */
function shortenedNote(count: number): string {
  if (!count) return "";
  const lines = count === 1 ? "1 ingredient line was too long and was" : `${count} ingredient lines were too long and were`;
  return ` ${lines} shortened; compare with the original page.`;
}

export function RecipeImport({ onImported }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<Failure | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (!url.trim()) return;
    setLoading(true);
    try {
      const recipe = await api.importRecipe(url.trim());
      setStatus(
        `Imported "${recipe.title}" (${recipe.ingredients.length} ingredients).${shortenedNote(recipe.shortenedIngredients)}`,
      );
      setUrl("");
      onImported();
    } catch (e) {
      setError(failure(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="recipe-import" onSubmit={submit}>
      <h3>Import a recipe from a URL</h3>
      <p className="hint">
        Paste a single recipe link from BBC Good Food, Arla Köket (arla.se), ICA (ica.se), or Apple News. This
        reads the structured recipe data the page already publishes for search engines — it only imports the one
        recipe you paste, nothing else on the site.
      </p>
      <ErrorMessage error={error} />
      {status && <p className="success" role="status">{status}</p>}
      <div className="import-row">
        <input
          type="url"
          aria-label="Recipe link"
          placeholder="https://www.bbcgoodfood.com/recipes/..."
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <button type="submit" disabled={loading}>
          {loading ? "Importing…" : "Import"}
        </button>
      </div>
    </form>
  );
}
