import { useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { Bench, Loose } from "../plate/Loose";
import { texts, useTexts } from "../i18n";
import { fromPage, keepDraft, keepPhoto, photoOfPage, unsaved } from "../kitchen/draft";
import { go } from "../lib/router";
import { useStored } from "../lib/store";
import { headingOf, recipeSource } from "../pastedPage";
import { Icon, Link } from "../ui/bits";

const asLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

const AROUND = ["tomat", "citron", "basilika", "vitlök", "morot", "paneer"];

/** One box for a link or a whole copied page, and a way to write it down instead. */
export function AddScreen() {
  const t = useTexts();
  const say = t.add;
  // Kept on the device, so a switch to another tab and back does not empty the box.
  const [text, setText] = useStored("add:paste", "");
  const [heading, setHeading] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [say]);
  const [replacing, setReplacing] = useState(false);
  const waiting = unsaved();
  const link = asLink(text);

  async function readIt() {
    setBusy(true);
    setError(null);
    try {
      const source = link ? text : recipeSource(text);
      const page = await api.draftRecipe(link ? { url: text.trim() } : { text: source });
      keepDraft(null, link ? fromPage(page, "", true) : fromPage(page, heading, source !== text));
      keepPhoto(null, photoOfPage(page));
      // The text has served its purpose; a failed read keeps it, this one does not.
      setText(null);
      go("/add/check");
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 0) setError(texts().add.offline);
      else if (link && (status === 422 || status === 413))
        setError(texts().add.cantRead);
      else if (status === 413) setError(texts().add.tooMuch);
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
          if (!text.trim()) return setError(say.nothing);
          if (waiting && !replacing) return setReplacing(true);
          void readIt();
        }}
      >
        <h1>{say.title}</h1>
        <label htmlFor="paste">{say.lead}</label>
        <textarea
          id="paste"
          rows={5}
          value={text}
          disabled={busy}
          placeholder={say.hint}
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
            <p>{say.unsaved(waiting?.title ?? "")}</p>
            <div className="sheet-row">
              <Link className="btn" to="/add/check">
                {say.goBack}
              </Link>
              <button className="btn soft" type="button" onClick={() => void readIt()}>
                {say.replace}
              </button>
            </div>
          </div>
        ) : (
          <div className="add-actions">
            <button className="btn" disabled={busy}>
              {busy ? say.reading : link ? say.get : say.read}
            </button>
            <Link className="btn soft" to="/add/check">
              <Icon name="pencil" size={20} /> {waiting ? say.goOn : say.write}
            </Link>
          </div>
        )}
        <p className="quiet small">{say.sites}</p>
        <p className="small add-more">
          <Link to="/add/ours">{t.recipes.pickOurs}</Link>
          <Link to="/add/file">{say.many}</Link>
        </p>
      </form>
      <Bench from={11} />
    </main>
  );
}
