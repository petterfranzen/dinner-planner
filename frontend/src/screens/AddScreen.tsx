import { useState } from "react";
import { api, ApiError } from "../api/client";
import { Bench, Loose } from "../plate/Loose";
import { fromPage, keepDraft, unsaved } from "../kitchen/draft";
import { useRecipes } from "../kitchen/recipes";
import { go } from "../lib/router";
import { headingOf, recipeSource } from "../pastedPage";
import { STARTERS } from "../starters";
import { Icon, Link } from "../ui/bits";
import { StarterShelf } from "./Starters";

const asLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

const AROUND = ["tomat", "citron", "basilika", "vitlök", "morot", "paneer"];

/** One box for a link or a whole copied page, and a way to write it down instead. */
export function AddScreen() {
  const [text, setText] = useState("");
  const [heading, setHeading] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const recipes = useRecipes();
  const waiting = unsaved();
  const link = asLink(text);

  async function readIt() {
    setBusy(true);
    setError(null);
    try {
      if (link) keepDraft(null, fromPage(await api.draftRecipe({ url: text.trim() }), "", true));
      else {
        const source = recipeSource(text);
        keepDraft(null, fromPage(await api.draftRecipe({ text: source }), heading, source !== text));
      }
      go("/add/check");
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 0) setError("There's no connection right now. What you pasted is still here.");
      else if (link && (status === 422 || status === 413))
        setError("That site doesn't let us read its page. Open the recipe, select all of it, copy, and paste the text here instead.");
      else if (status === 413) setError("That is too much text. Copy only the recipe, from its name to the end of the method.");
      else setError((e as Error).message);
    } finally {
      setBusy(false);
      setReplacing(false);
    }
  }

  return (
    <main className="add">
      <Loose foods={AROUND} places={6} />
      <form
        className="add-box"
        onSubmit={(event) => {
          event.preventDefault();
          if (!text.trim()) return setError("Paste a link or a recipe first.");
          if (waiting && !replacing) return setReplacing(true);
          void readIt();
        }}
      >
        <h1>Add a recipe</h1>
        <label htmlFor="paste">Paste a link, or the whole recipe copied from any page. Swedish or English.</label>
        <textarea
          id="paste"
          rows={5}
          value={text}
          disabled={busy}
          placeholder={"https://www.arla.se/recept/…\n\nor\n\nPannkakor\n3 dl mjöl, 6 dl mjölk …"}
          aria-describedby={error ? "add-error" : undefined}
          onChange={(event) => {
            setText(event.target.value);
            if (!event.target.value.trim()) setHeading("");
          }}
          onPaste={(event) => {
            const { selectionStart, selectionEnd, value } = event.currentTarget;
            const found = headingOf(event.clipboardData.getData("text/html"));
            setHeading((before) => (selectionStart === 0 && selectionEnd === value.length ? found : before || found));
          }}
        />
        {error && (
          <p className="error" id="add-error" role="alert">
            {error}
          </p>
        )}
        {replacing ? (
          <div className="notice" role="alert">
            <p>You have an unsaved recipe{waiting?.title ? `, ${waiting.title}` : ""}. Reading this one replaces it.</p>
            <div className="sheet-row">
              <Link className="btn" to="/add/check">
                Go back to it
              </Link>
              <button className="btn soft" type="button" onClick={() => void readIt()}>
                Replace it
              </button>
            </div>
          </div>
        ) : (
          <div className="add-actions">
            <button className="btn" disabled={busy}>
              {busy ? "Reading…" : link ? "Get the recipe" : "Read the recipe"}
            </button>
            <Link className="btn soft" to="/add/check">
              <Icon name="pencil" size={20} /> {waiting ? "Continue your unsaved recipe" : "Write it yourself"}
            </Link>
          </div>
        )}
        <p className="quiet small">Links work with Arla, and with some others. ICA and BBC Good Food don&rsquo;t let us read their pages: copy the page there, and paste it here.</p>
        <p className="small">
          <Link to="/add/file">Add many from a file</Link>
        </p>
      </form>
      {recipes && STARTERS.some((s) => !recipes.some((r) => r.title === s.title)) && (
        <section>
          <h2>Or start with one of ours</h2>
          <StarterShelf />
        </section>
      )}
      <Bench from={11} />
    </main>
  );
}
