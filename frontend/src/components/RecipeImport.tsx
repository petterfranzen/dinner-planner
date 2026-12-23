import { useState } from "react";
import { api, ApiError, type RecipeDraft } from "../api/client";
import { headingOf, recipeSource } from "../pastedPage";
import { ErrorMessage, failure, type Failure } from "./ErrorMessage";

interface Props {
  onImported: () => void;
  /** Opens the draft in the form. False when the user keeps what is there. */
  onDraft: (draft: RecipeDraft) => boolean;
}

/** Tells the user when long ingredient lines were cut, or nothing. */
function shortenedNote(count: number): string {
  if (!count) return "";
  const lines = count === 1 ? "1 ingredient line was too long and was" : `${count} ingredient lines were too long and were`;
  return ` ${lines} shortened; compare with the original page.`;
}

/** The link works, but the page can't be fetched or read: copying it can still help. */
const pastingHelps = (e: unknown) => e instanceof ApiError && (e.status === 422 || e.status === 413);

export function RecipeImport({ onImported, onDraft }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<Failure | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [pasted, setPasted] = useState("");
  // The page's own heading, when the browser copied it along: a better title than one found in the text.
  const [heading, setHeading] = useState("");
  const [pasteError, setPasteError] = useState<Failure | null>(null);
  const [reading, setReading] = useState(false);

  function clearMessages() {
    setError(null);
    setStatus(null);
    setPasteError(null);
  }

  async function submitLink(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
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
      // Shown, and scrolled to, right above the box to paste in.
      if (pastingHelps(e)) setPasteError(failure(e));
      else setError(failure(e));
    } finally {
      setLoading(false);
    }
  }

  function changePasted(value: string) {
    setPasted(value);
    if (!value.trim()) setHeading("");
  }

  async function submitPasted(e: React.FormEvent) {
    e.preventDefault();
    clearMessages();
    if (!pasted.trim()) {
      setPasteError(failure("Paste the recipe first."));
      return;
    }
    setReading(true);
    try {
      const draft = await api.draftRecipe(recipeSource(pasted));
      if (onDraft({ ...draft, title: heading || draft.title })) {
        setPasted("");
        setHeading("");
        setUrl("");
      }
    } catch (e) {
      const tooLong = e instanceof ApiError && e.status === 413;
      setPasteError(failure(tooLong ? "That is too much text. Copy only the recipe, from its title to the end of the method." : e));
    } finally {
      setReading(false);
    }
  }

  return (
    <div className="recipe-import">
      <form className="import-link" onSubmit={submitLink}>
        <h3>Import from a link</h3>
        <p className="hint">
          Works with recipes on arla.se. An Apple News link sometimes works. For any other site, such as ICA or BBC Good
          Food, paste a copied recipe instead.
        </p>
        <ErrorMessage error={error} />
        {status && <p className="success" role="status">{status}</p>}
        <div className="import-row">
          <input
            type="url"
            aria-label="Recipe link"
            placeholder="https://www.arla.se/recept/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <button type="submit" disabled={loading}>
            {loading ? "Importing…" : "Import"}
          </button>
        </div>
      </form>

      <form className="import-paste" onSubmit={submitPasted}>
        <h3 id="paste-heading">Paste a copied recipe</h3>
        <ErrorMessage error={pasteError} />
        <p className="hint">Works with any site, in Swedish or English. Open the recipe in your browser, then:</p>
        <ul className="hint">
          <li>
            <strong>On a phone:</strong> press and hold the recipe&rsquo;s title, drag the lower handle to the end of the
            method, and tap Copy.
          </li>
          <li>
            <strong>On a computer:</strong> press Ctrl+A, then Ctrl+C (on a Mac: ⌘A, then ⌘C).
          </li>
          <li>Come back here and paste it in the box.</li>
        </ul>
        <textarea
          rows={5}
          aria-labelledby="paste-heading"
          placeholder={"Pannkakor\nIngredienser\n3 dl mjöl …"}
          value={pasted}
          disabled={reading}
          onChange={(e) => changePasted(e.target.value)}
          onPaste={(e) => {
            const { selectionStart, selectionEnd, value } = e.currentTarget;
            const replacesAll = selectionStart === 0 && selectionEnd === value.length;
            const found = headingOf(e.clipboardData.getData("text/html"));
            setHeading((before) => (replacesAll ? found : before || found));
          }}
        />
        <button type="submit" disabled={reading}>
          {reading ? "Reading…" : "Fill in the form"}
        </button>
        <p className="hint">Nothing is saved until you have checked it.</p>
      </form>
    </div>
  );
}
