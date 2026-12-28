import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, isConflict } from "../api/client";
import { texts, useTexts } from "../i18n";
import { BLANK, draftKey, fromRecipe, keepDraft, keepPhoto, photoFor, photoOfPage, printOf, unsaved, type Draft } from "../kitchen/draft";
import { artFrom, loadRecipe, photosKept, saveRecipe, useDetails, useRecipes } from "../kitchen/recipes";
import { formatAmount, readLines } from "../lib/ingredients";
import { back, go } from "../lib/router";
import { currentTurn } from "../lib/session";
import { useStored } from "../lib/store";
import { langOf, stepsOf } from "../lib/text";
import { DishArt, groundOf, Icon, Stepper, Loading, Unreachable } from "../ui/bits";
import { PhotoButton, Thumb } from "../ui/photo";
import { toast } from "../ui/toast";
import { Gone, sendPhoto } from "./RecipeScreen";

const bold = (text: string) => <strong>{text}</strong>;
const linesOf = (text: string) => text.split("\n").filter((line) => line.trim());

/** Writes a recipe down, or checks one that was read from a page. A new one needs a photo; an older one without is asked for it. */
export function EditScreen({ id }: { id: number | null }) {
  const t = useTexts();
  const details = useDetails();
  const stored = id === null ? null : details[id];
  const [kept, setKept] = useStored<Draft | null>(draftKey(id), null);
  const [photo, setPhoto] = useState(() => photoFor(id));
  /** A photo takes a moment to get ready, on a slow phone long enough to press save meanwhile. */
  const coming = useRef<Promise<Blob | null> | null>(null);
  const latest = async () => {
    for (;;) {
      const last = coming.current;
      const photo = await last;
      if (last === coming.current) return photo;
    }
  };
  const asked = photosKept(useRecipes());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [t]);
  // On a small screen the button that puts it right is far above the one that was pressed.
  const [noPhoto, setNoPhoto] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!noPhoto) return;
    const button = form.current?.querySelector<HTMLElement>(".ask-photo");
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "center" });
  }, [noPhoto]);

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

  const original = useMemo(() => (stored ? fromRecipe(stored) : BLANK), [stored, t]);
  const draft = kept ?? original;
  const now = printOf(stored);
  const change = (part: Partial<Draft>) => setKept({ ...draft, from: draft.from ?? now, ...part });
  const changedElsewhere = fetched === "yes" && id !== null && kept?.from !== undefined && kept.from !== now;

  // The picture that came with a page is too large to keep with the text, so after a reload it is fetched once more.
  const pictured = id === null && !photo && draft.source?.picture ? draft.source.url : null;
  useEffect(() => {
    if (!pictured) return;
    const mine = currentTurn();
    const again = api.draftRecipe({ url: pictured }).then(photoOfPage, () => null);
    coming.current = again;
    void again.then(async (picture) => {
      // They may have chosen one, thrown the draft away or signed out meanwhile. A file that can't be read is no choice.
      if (!picture || (await latest()) !== picture || mine !== currentTurn() || unsaved()?.source?.url !== pictured) return;
      keepPhoto(null, picture);
      setPhoto(picture);
      setError(null);
    });
  }, [pictured]);

  const rows = readLines(linesOf(draft.ingredients), stored?.ingredients ?? []);
  const plate = { title: draft.title || t.edit.newRecipe, foods: rows.map((r) => r.name), photo: stored ? artFrom(stored.photo) : asked ? null : undefined };
  const steps = stepsOf(draft.method);

  async function save() {
    if (!draft.title.trim()) return setError(t.edit.noTitle);
    if (rows.length === 0) return setError(t.edit.noIngredients);
    setSaving(true);
    setError(null);
    const picture = (await coming.current) ?? photo;
    if (id === null && asked && !picture) {
      setSaving(false);
      setNoPhoto((times) => times + 1);
      return setError(texts().edit.noPhoto);
    }
    try {
      const recipe = { title: draft.title.trim(), servings: draft.servings, instructions: draft.method.trim(), ingredients: rows };
      const saved = await saveRecipe(id === null && draft.source ? { ...recipe, sourceUrl: draft.source.url } : recipe, id);
      keepDraft(id, null);
      go(`/recipes/${saved.id}`, true);
      toast(id === null ? texts().edit.saved : texts().edit.changesSaved);
      // The recipe is saved whatever happens to its photo. If that fails it can be sent again, and the recipe's page asks for it.
      if (picture && saved.photo !== undefined) void sendPhoto(saved.id, picture);
    } catch (e) {
      // The new version is kept now, so the page says that it changed, and saving once more is a choice.
      if (isConflict(e)) setFetched("yes");
      setError(e instanceof ApiError ? e.message : texts().edit.offline);
      setSaving(false);
    }
  }

  function discard() {
    const before = kept;
    const chosen = photo;
    keepDraft(id, null);
    if (id === null) go("/add", true);
    else back(`/recipes/${id}`);
    if (before) toast(t.edit.thrownAway, { label: t.common.undo, run: () => { keepDraft(id, before); keepPhoto(id, chosen); go(id === null ? "/add/check" : `/recipes/${id}/edit`); } });
  }

  // Without an answer, only a change that was already under way can go on.
  if (fetched === null && !kept) return <Loading />;
  if (fetched === "gone" && !(stored && kept)) return <Gone />;
  if (id !== null && !(stored && (fetched === "yes" || kept))) return <Unreachable title={t.recipe.cantOpen} retry={fetchIt} />;
  return (
    <main className="edit">
      <h1 className="hidden">{id === null ? t.edit.newRecipe : t.recipe.edit}</h1>
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <header className="edit-hero" data-ground={groundOf(plate)}>
          <div className="hero-bar">
            <button type="button" className="round" aria-label={t.recipe.back} onClick={() => back(id === null ? "/add" : `/recipes/${id}`)}>
              <Icon name="left" />
            </button>
          </div>
          <label>
            <span>{t.edit.name}</span>
            <textarea
              rows={2}
              value={draft.title}
              maxLength={300}
              lang={langOf(draft.title)}
              placeholder={t.edit.nameHint}
              onChange={(event) => change({ title: event.target.value.replace(/\n/g, " ") })}
            />
          </label>
          <Stepper value={draft.servings} onChange={(servings) => change({ servings })} />
          {asked && !stored?.photo && (
            <PhotoButton
              className="btn soft ask-photo"
              label={photo ? t.recipe.changePhoto : t.recipe.addPhoto}
              disabled={saving}
              onChosen={(chosen) => {
                const before = coming.current;
                coming.current = chosen.then((photo) => photo ?? before);
              }}
              onPhoto={(chosen) => {
                keepPhoto(id, chosen);
                setPhoto(chosen);
                setError(null);
                if (draft.source?.picture) change({ source: { ...draft.source, picture: false } });
              }}
            />
          )}
          {photo ? (
            <span className="art" aria-hidden="true">
              <Thumb className="plate painted" photo={photo} />
            </span>
          ) : (
            <DishArt dish={plate} />
          )}
        </header>

        <div className="edit-body">
          {changedElsewhere && (
            <div className="notice wide-notice" role="status">
              <p>
                {t.edit.changedElsewhere(bold)}
              </p>
            </div>
          )}
          {draft.read && (
            <div className="notice wide-notice">
              <p>
                {t.edit.notSaved(draft.source?.site ?? null, bold)}
              </p>
              {draft.checks.length > 0 && (
                <ul>
                  {draft.checks.map((check, i) => (
                    <li key={i}>{typeof check === "string" ? check : t.edit.checks[check.say](check.about)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="field">
            <label htmlFor="edit-ingredients">
              {t.recipe.ingredients} <span className="quiet">{t.edit.onePerLine}</span>
            </label>
            <textarea
              id="edit-ingredients"
              className="grow"
              rows={Math.max(6, draft.ingredients.split("\n").length + 1)}
              value={draft.ingredients}
              lang={langOf(draft.ingredients)}
              placeholder={t.edit.ingredientsHint}
              onChange={(event) => change({ ingredients: event.target.value })}
            />
            {rows.length > 0 && (
              <p className="read-as quiet small">
                {t.edit.readAs(rows.length, rows.slice(0, 3).map((r) => [formatAmount(r.quantity, r.unit), r.name].filter(Boolean).join(" ")).join(", "))}
                {rows.length > 3 && " …"}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="edit-method">
              {t.recipe.method} <span className="quiet">{t.edit.oneStepPerLine}</span>
            </label>
            <textarea
              id="edit-method"
              className="grow"
              rows={Math.max(6, Math.ceil(draft.method.length / 52) + steps.length)}
              value={draft.method}
              lang={langOf(draft.method)}
              placeholder={t.edit.methodHint}
              onChange={(event) => change({ method: event.target.value })}
            />
            {steps.length > 0 && <p className="quiet small">{t.edit.steps(steps.length)}</p>}
            {draft.leftOut && (
              <details className="left-out">
                <summary>{t.edit.leftOut}</summary>
                <p>{draft.leftOut}</p>
                <button type="button" className="text-btn" onClick={() => change({ method: `${draft.method}\n${draft.leftOut}`, leftOut: "" })}>
                  {t.edit.putBack}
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
            {saving ? t.edit.saving : id === null ? t.edit.save : t.edit.saveChanges}
          </button>
          {(kept || photo) && (
            <button type="button" className="btn soft" disabled={saving} onClick={discard}>
              {id === null ? t.edit.throwAway : t.edit.throwAwayChanges}
            </button>
          )}
          {kept && <span className="quiet small">{t.edit.kept}</span>}
        </div>
      </form>
    </main>
  );
}
