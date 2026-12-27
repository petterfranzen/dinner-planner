import { memo, useEffect, useRef, useState } from "react";
import { useTexts, type Say } from "../i18n";
import { changeItem, chooseAll, forgetFile, openFile, problemOf, rowsOf, saveChosen, standingOf, stopSaving, useFileImport, type FileImport, type Item, type Standing } from "../kitchen/fileImport";
import { useRecipes } from "../kitchen/recipes";
import { FileProblem } from "../lib/recipeFile";
import { langOf, stepsOf } from "../lib/text";
import type { Recipe } from "../types";
import { DishArt, Icon, Link, Stepper } from "../ui/bits";

const NONE: Recipe[] = [];
const isSaved = (standing: Standing) => standing === "done" || standing === "photo" || standing === "crop";

/** Many recipes from one file: chosen, looked through, and saved in one go. */
export function FileScreen() {
  const file = useFileImport();
  return file ? <Review file={file} /> : <Choose />;
}

function Choose() {
  const t = useTexts();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<Say | null>(null);

  async function read(file: File) {
    setReading(true);
    setError(null);
    try {
      await openFile(file);
    } catch (e) {
      setError(() => (e instanceof FileProblem ? e.say : (t: Parameters<Say>[0]) => t.file.cantOpen));
    }
    setReading(false);
  }

  return (
    <main className="add">
      <div className="add-box">
        <h1>{t.file.title}</h1>
        <p className="lead">{t.file.lead}</p>
        {error && (
          <p className="error" role="alert">
            {error(t)}
          </p>
        )}
        <div className="add-actions">
          <button className="btn" disabled={reading} onClick={() => input.current?.click()}>
            {reading ? t.add.reading : t.file.choose}
          </button>
          <Link className="btn soft" to="/add">
            {t.file.one}
          </Link>
        </div>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label={t.file.label}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = "";
            if (chosen) void read(chosen);
          }}
        />
      </div>
    </main>
  );
}

function Review({ file }: { file: FileImport }) {
  const t = useTexts();
  const recipes = useRecipes() ?? NONE;
  const { items, saving, stopped } = file;
  const all = items.map((item) => ({ item, ...standingOf(item, recipes) }));
  const left = all.filter(({ standing }) => standing !== "done");
  const chosen = left.filter(({ item }) => item.chosen);
  const wrong = chosen.filter(({ item, standing }) => !isSaved(standing) && problemOf(item)).length;
  const photos = chosen.filter(({ standing }) => standing === "photo").length;
  const crops = chosen.filter(({ standing }) => standing === "crop").length;
  const fresh = chosen.length - wrong - photos - crops;
  const done = all.length - left.length;

  // With large text the message takes the bar out of its place at the edge of the screen (see recipes.css).
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (stopped) foot.current?.scrollIntoView({ block: "nearest" });
  }, [stopped]);

  return (
    <main className="file">
      <header className="page-head">
        <h1>{left.length === 0 ? t.file.allIn : t.file.inFile(all.length)}</h1>
        {left.length > 0 && (
          <p className="lead">
            {t.file.look}
            {done > 0 && ` ${t.file.alreadyIn(done)}`}
          </p>
        )}
        <div className="file-tools">
          {left.length > 1 && (
            <button className="text-btn" disabled={saving !== null} onClick={() => chooseAll(chosen.length < left.length)}>
              {chosen.length < left.length ? t.file.tickAll : t.file.untickAll}
            </button>
          )}
          <button className="text-btn" disabled={saving !== null} onClick={forgetFile}>
            {t.file.another}
          </button>
        </div>
      </header>
      <ul className="file-list">
        {all.map(({ item, standing, recipe }) => (
          <Row key={item.key} item={item} standing={standing} savedAs={recipe?.id} busy={saving !== null} />
        ))}
      </ul>
      <div className="edit-foot" ref={foot}>
        {stopped && (
          <p className="error" role="alert">
            {stopped(t)} {t.file.goOn}
          </p>
        )}
        {wrong > 0 && !saving && (
          <p className="file-wrong">
            {t.file.wrong(wrong)}
          </p>
        )}
        {saving ? (
          <>
            <progress aria-label={t.file.saved} value={saving.done} max={saving.of} />
            <button className="btn soft" disabled={saving.stopping} onClick={stopSaving}>
              {saving.stopping ? t.file.stopping : t.file.stop}
            </button>
            <span className="quiet small">
              {t.file.progress(saving.done, saving.of)}
            </span>
          </>
        ) : left.length === 0 ? (
          <Link className="btn" to="/recipes" onClick={forgetFile}>
            {t.file.seeRecipes}
          </Link>
        ) : (
          <button className="btn" disabled={chosen.length === wrong} onClick={() => void saveChosen()}>
            {t.file.save(fresh, photos, crops)}
          </button>
        )}
      </div>
      <p className="hidden" role="status">
        {saving ? t.file.savingNow : done > 0 ? t.file.status(done, all.length) : ""}
      </p>
    </main>
  );
}

const Row = memo(function Row({ item, standing, savedAs, busy }: { item: Item; standing: Standing; savedAs?: number; busy: boolean }) {
  const t = useTexts();
  const [open, setOpen] = useState(false);
  const change = (part: Partial<Item>) => changeItem(item.key, { refused: null, ...part });
  const saved = isSaved(standing);
  const rows = rowsOf(item);
  const steps = stepsOf(item.method).length;
  const problem = saved ? null : problemOf(item);
  const name = item.title.trim() || t.file.noName;
  const id = `file-${item.key.slice(0, 12)}`;
  return (
    <li className="file-item" data-saved={standing === "done" || undefined}>
      <div className="file-row">
        {standing === "done" ? (
          <span className="file-done">
            <Icon name="check" />
          </span>
        ) : (
          <label className="file-tick">
            <input type="checkbox" aria-label={t.file.saveOne(name)} checked={item.chosen} disabled={busy} onChange={(event) => change({ chosen: event.target.checked })} />
          </label>
        )}
        <span className="file-photo">
          {item.photo ? (
            <Thumb photo={item.photo} onUnreadable={() => changeItem(item.key, { photo: null, notes: [...item.notes, (t) => t.file.filePhotoUnread] })} />
          ) : (
            <DishArt dish={{ title: name, foods: rows.map((row) => row.name) }} />
          )}
        </span>
        <div className="file-text">
          <h2 lang={langOf(name)}>{name}</h2>
          <p className="quiet small">
            {t.file.facts(t.count.ingredients(rows.length), steps, item.servings)}
          </p>
          {standing === "done" && (
            <p className="small">
              <Link to={`/recipes/${savedAs}`}>{t.file.isIn}</Link>
            </p>
          )}
          {standing === "photo" && <p className="small">{t.file.noPhotoYet}</p>}
          {standing === "crop" && <p className="small">{t.file.noCropYet}</p>}
          {standing === "namesake" && (
            <p className="small">
              {t.file.namesake((text) => (
                <Link to={`/recipes/${savedAs}`}>{text}</Link>
              ))}
            </p>
          )}
          {item.notes.map((note, i) => (
            <p className="small" key={i}>
              {note(t)}
            </p>
          ))}
          {(item.refused ?? problem) && <p className="error small">{(item.refused ?? problem)!(t)}</p>}
        </div>
        {!saved && (
          <button className="btn soft" aria-expanded={open} aria-controls={id} aria-label={open ? t.file.closeOne(name) : t.file.checkOne(name)} onClick={() => setOpen(!open)}>
            {open ? t.common.close : t.file.check}
          </button>
        )}
      </div>
      {open && !saved && (
        <fieldset className="file-edit" id={id} disabled={busy}>
          <legend className="hidden">{name}</legend>
          <div className="field">
            <label htmlFor={`${id}-title`}>{t.file.name}</label>
            <textarea id={`${id}-title`} rows={1} maxLength={300} value={item.title} lang={langOf(item.title)} onChange={(event) => change({ title: event.target.value.replace(/\n/g, " ") })} />
            <Stepper value={item.servings} onChange={(servings) => change({ servings })} />
            {item.sourceUrl && <p className="quiet small">{t.file.from(new URL(item.sourceUrl).hostname.replace(/^www\./, ""))}</p>}
          </div>
          <div className="field">
            <label htmlFor={`${id}-ingredients`}>
              {t.recipe.ingredients} <span className="quiet">{t.edit.onePerLine}</span>
            </label>
            <textarea id={`${id}-ingredients`} rows={Math.max(4, item.ingredients.split("\n").length)} value={item.ingredients} lang={langOf(item.ingredients)} onChange={(event) => change({ ingredients: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-method`}>
              {t.recipe.method} <span className="quiet">{t.edit.oneStepPerLine}</span>
            </label>
            <textarea id={`${id}-method`} rows={Math.max(4, Math.ceil(item.method.length / 52) + steps)} value={item.method} lang={langOf(item.method)} onChange={(event) => change({ method: event.target.value })} />
          </div>
        </fieldset>
      )}
    </li>
  );
});

/** Photos are opened one at a time: a whole file of them at once is more than a phone can hold. */
let opening: Promise<unknown> = Promise.resolve();

function Thumb({ photo, onUnreadable }: { photo: Blob; onUnreadable: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const failed = useRef(onUnreadable);
  failed.current = onUnreadable;
  useEffect(() => {
    let gone = false;
    opening = opening.then(async () => {
      if (gone) return;
      try {
        const image = await createImageBitmap(photo, { resizeWidth: 240, resizeQuality: "medium" });
        if (!gone && canvas.current) {
          canvas.current.width = image.width;
          canvas.current.height = image.height;
          canvas.current.getContext("2d")!.drawImage(image, 0, 0);
        }
        image.close();
      } catch {
        if (!gone) failed.current();
      }
    });
    return () => {
      gone = true;
    };
  }, [photo]);
  return <canvas ref={canvas} aria-hidden="true" />;
}
