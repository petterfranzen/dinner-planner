import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, isConflict } from "../api/client";
import { BLANK, draftKey, fromRecipe, keepDraft, type Draft } from "../kitchen/draft";
import { deleteRecipe, loadRecipe, saveRecipe, useDetails } from "../kitchen/recipes";
import { formatAmount, readLines } from "../lib/ingredients";
import { back, go } from "../lib/router";
import { useStored } from "../lib/store";
import { langOf, stepsOf } from "../lib/text";
import { DishArt, groundOf, Icon, Stepper, Loading, Unreachable } from "../ui/bits";
import { toast } from "../ui/toast";
import { Gone } from "./RecipeScreen";

const linesOf = (text: string) => text.split("\n").filter((line) => line.trim());

/** Writes a recipe down, or checks one that was read from a page. The plate fills up as the ingredients do. */
export function EditScreen({ id }: { id: number | null }) {
  const details = useDetails();
  const stored = id === null ? null : details[id];
  const [kept, setKept] = useStored<Draft | null>(draftKey(id), null);
  const [{ imported, shortened }] = useState(() => {
    const asked = new URLSearchParams(location.search);
    return { imported: asked.has("imported"), shortened: Number(asked.get("shortened")) > 0 };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Always starts from what the server has now: a copy kept here may be older than a change made elsewhere.
  const [fetched, setFetched] = useState<"yes" | "no" | "gone" | null>(id === null ? "yes" : null);
  const fetchIt = useCallback(() => {
    if (id === null) return;
    setFetched(null);
    loadRecipe(id).then(
      () => setFetched("yes"),
      (error) => setFetched(error instanceof ApiError && error.status === 404 ? "gone" : "no"),
    );
  }, [id]);
  useEffect(fetchIt, [fetchIt]);

  const original = useMemo(() => (stored ? fromRecipe(stored) : BLANK), [stored]);
  const draft = kept ?? original;
  const now = JSON.stringify(original);
  const change = (part: Partial<Draft>) => setKept({ ...draft, from: draft.from ?? now, ...part });
  const changedElsewhere = fetched === "yes" && id !== null && kept?.from !== undefined && kept.from !== now;

  const rows = readLines(linesOf(draft.ingredients), stored?.ingredients ?? []);
  const plate = { title: draft.title || "New recipe", foods: rows.map((r) => r.name) };
  const steps = stepsOf(draft.method);

  async function save() {
    if (!draft.title.trim()) return setError("Give the recipe a name.");
    if (rows.length === 0) return setError("Add at least one ingredient.");
    setSaving(true);
    setError(null);
    try {
      const saved = await saveRecipe({ title: draft.title.trim(), servings: draft.servings, instructions: draft.method.trim(), ingredients: rows }, id);
      keepDraft(id, null);
      go(`/recipes/${saved.id}`, true);
      toast(id === null ? "Saved to your recipes." : "Changes saved.");
    } catch (e) {
      // The new version is kept now, so the page says that it changed, and saving once more is a choice.
      if (isConflict(e)) setFetched("yes");
      setError(e instanceof ApiError ? e.message : "There's no connection right now. The recipe is kept here until you save it.");
      setSaving(false);
    }
  }

  function discard() {
    const before = kept;
    keepDraft(id, null);
    if (id === null) go("/add", true);
    else back(`/recipes/${id}`);
    if (before) toast("Changes thrown away.", { label: "Undo", run: () => { keepDraft(id, before); go(id === null ? "/add/check" : `/recipes/${id}/edit`); } });
  }

  // Without an answer, only a change that was already under way can go on.
  if (fetched === null && !kept) return <Loading />;
  if (fetched === "gone" && !(stored && kept)) return <Gone />;
  if (id !== null && !(stored && (fetched === "yes" || kept))) return <Unreachable title="The recipe can’t be opened" retry={fetchIt} />;
  return (
    <main className="edit">
      <h1 className="hidden">{id === null ? "New recipe" : "Edit recipe"}</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <header className="edit-hero" data-ground={groundOf(plate)}>
          <div className="hero-bar">
            <button type="button" className="round" aria-label="Back" onClick={() => back(id === null ? "/add" : `/recipes/${id}`)}>
              <Icon name="left" />
            </button>
          </div>
          <label>
            <span>Name of the dish</span>
            <textarea
              rows={2}
              value={draft.title}
              maxLength={300}
              lang={langOf(draft.title)}
              placeholder="Pannkakor med bär"
              onChange={(event) => change({ title: event.target.value.replace(/\n/g, " ") })}
            />
          </label>
          <Stepper value={draft.servings} onChange={(servings) => change({ servings })} />
          <DishArt dish={plate} />
        </header>

        <div className="edit-body">
          {imported && stored && !kept && (
            <div className="notice wide-notice">
              <p>
                <strong>Saved{stored.source_site ? ` from ${stored.source_site}` : ""}.</strong> Compare it with the page, and correct anything that looks wrong.
                {shortened && " A very long ingredient line was shortened."}
              </p>
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  deleteRecipe(stored.id).then(
                    () => {
                      go("/add", true);
                      toast("It was not kept.");
                    },
                    () => toast("It wasn't removed. Try again."),
                  )
                }
              >
                Don&rsquo;t keep it
              </button>
            </div>
          )}
          {changedElsewhere && (
            <div className="notice wide-notice" role="status">
              <p>
                <strong>This recipe was changed somewhere else</strong> after you began. Saving puts yours in its place; throwing yours away shows the new one.
              </p>
            </div>
          )}
          {draft.read && (
            <div className="notice wide-notice">
              <p>
                <strong>Not saved yet.</strong> Compare it with the page first.
              </p>
              {draft.checks.length > 0 && (
                <ul>
                  {draft.checks.map((check) => (
                    <li key={check}>{check}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor="edit-ingredients">
              Ingredients <span className="quiet">one per line</span>
            </label>
            <textarea
              id="edit-ingredients"
              className="grow"
              rows={Math.max(6, draft.ingredients.split("\n").length + 1)}
              value={draft.ingredients}
              lang={langOf(draft.ingredients)}
              placeholder={"2,5 dl vetemjöl\n6 dl mjölk\n3 ägg"}
              onChange={(event) => change({ ingredients: event.target.value })}
            />
            {rows.length > 0 && (
              <p className="read-as quiet small">
                Read as {rows.length}: {rows.slice(0, 3).map((r) => [formatAmount(r.quantity, r.unit), r.name].filter(Boolean).join(" ")).join(", ")}
                {rows.length > 3 && " …"}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="edit-method">
              Method <span className="quiet">one step per line</span>
            </label>
            <textarea
              id="edit-method"
              className="grow"
              rows={Math.max(6, Math.ceil(draft.method.length / 52) + steps.length)}
              value={draft.method}
              lang={langOf(draft.method)}
              placeholder={"Vispa mjöl och salt med hälften av mjölken.\nLåt smeten vila i 10 minuter."}
              onChange={(event) => change({ method: event.target.value })}
            />
            {steps.length > 0 && <p className="quiet small">{steps.length === 1 ? "1 step" : `${steps.length} steps`} in cooking mode</p>}
            {draft.leftOut && (
              <details className="left-out">
                <summary>Page text left out of the end</summary>
                <p>{draft.leftOut}</p>
                <button type="button" className="text-btn" onClick={() => change({ method: `${draft.method}\n${draft.leftOut}`, leftOut: "" })}>
                  Put it back
                </button>
              </details>
            )}
          </div>
        </div>

        <div className="edit-foot">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="btn" disabled={saving}>
            {saving ? "Saving…" : id === null ? "Save recipe" : "Save changes"}
          </button>
          {kept && (
            <button type="button" className="btn soft" onClick={discard}>
              Throw away{id === null ? "" : " changes"}
            </button>
          )}
          {kept && <span className="quiet small">Kept on this device until you save</span>}
        </div>
      </form>
    </main>
  );
}
