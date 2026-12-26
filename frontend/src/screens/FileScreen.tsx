import { memo, useEffect, useRef, useState } from "react";
import { changeItem, chooseAll, forgetFile, openFile, problemOf, rowsOf, saveChosen, standingOf, stopSaving, useFileImport, type FileImport, type Item, type Standing } from "../kitchen/fileImport";
import { useRecipes } from "../kitchen/recipes";
import { FileProblem } from "../lib/recipeFile";
import { count, langOf, stepsOf } from "../lib/text";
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
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function read(file: File) {
    setReading(true);
    setError(null);
    try {
      await openFile(file);
    } catch (e) {
      setError(e instanceof FileProblem ? e.message : "That file can't be opened. Choose it again.");
    }
    setReading(false);
  }

  return (
    <main className="add">
      <div className="add-box">
        <h1>Recipes from a file</h1>
        <p className="lead">Choose a file made for Dinner planner. Its name ends in .json. You see every recipe before anything is saved.</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="add-actions">
          <button className="btn" disabled={reading} onClick={() => input.current?.click()}>
            {reading ? "Reading…" : "Choose a file"}
          </button>
          <Link className="btn soft" to="/add">
            Add one recipe instead
          </Link>
        </div>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="File of recipes"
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
  const what = [fresh > 0 && count(fresh, "recipe"), photos > 0 && count(photos, "photo"), crops > 0 && count(crops, "round picture")].filter(Boolean).join(", ").replace(/, (?=[^,]*$)/, " and ");
  // With large text the message takes the bar out of its place at the edge of the screen (see recipes.css).
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (stopped) foot.current?.scrollIntoView({ block: "nearest" });
  }, [stopped]);

  return (
    <main className="file">
      <header className="page-head">
        <h1>{left.length === 0 ? "All in your recipes" : `${count(all.length, "recipe")} in the file`}</h1>
        {left.length > 0 && (
          <p className="lead">
            Look them through first. Only the ticked ones are saved.
            {done > 0 && ` ${done} ${done === 1 ? "is" : "are"} in your recipes already.`}
          </p>
        )}
        <div className="file-tools">
          {left.length > 1 && (
            <button className="text-btn" disabled={saving !== null} onClick={() => chooseAll(chosen.length < left.length)}>
              {chosen.length < left.length ? "Tick all" : "Untick all"}
            </button>
          )}
          <button className="text-btn" disabled={saving !== null} onClick={forgetFile}>
            Choose another file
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
            {stopped} What was saved is safe. Save again to go on with the rest.
          </p>
        )}
        {wrong > 0 && !saving && (
          <p className="file-wrong">
            {count(wrong, "ticked recipe")} {wrong === 1 ? "needs" : "need"} a change first.
          </p>
        )}
        {saving ? (
          <>
            <progress aria-label="Saved" value={saving.done} max={saving.of} />
            <button className="btn soft" disabled={saving.stopping} onClick={stopSaving}>
              {saving.stopping ? "Stopping…" : "Stop"}
            </button>
            <span className="quiet small">
              {saving.done} of {saving.of} saved
            </span>
          </>
        ) : left.length === 0 ? (
          <Link className="btn" to="/recipes" onClick={forgetFile}>
            See your recipes
          </Link>
        ) : (
          <button className="btn" disabled={!what} onClick={() => void saveChosen()}>
            {what ? `Save ${what}` : "Save"}
          </button>
        )}
      </div>
      <p className="hidden" role="status">
        {saving ? "Saving" : done > 0 ? `${done} of ${all.length} in your recipes` : ""}
      </p>
    </main>
  );
}

const Row = memo(function Row({ item, standing, savedAs, busy }: { item: Item; standing: Standing; savedAs?: number; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const change = (part: Partial<Item>) => changeItem(item.key, { refused: null, ...part });
  const saved = isSaved(standing);
  const rows = rowsOf(item);
  const steps = stepsOf(item.method).length;
  const problem = saved ? null : problemOf(item);
  const name = item.title.trim() || "No name";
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
            <input type="checkbox" aria-label={`Save ${name}`} checked={item.chosen} disabled={busy} onChange={(event) => change({ chosen: event.target.checked })} />
          </label>
        )}
        <span className="file-photo">
          {item.photo ? (
            <Thumb photo={item.photo} onUnreadable={() => changeItem(item.key, { photo: null, notes: [...item.notes, "The photo in the file can't be read."] })} />
          ) : (
            <DishArt dish={{ title: name, foods: rows.map((row) => row.name) }} />
          )}
        </span>
        <div className="file-text">
          <h2 lang={langOf(name)}>{name}</h2>
          <p className="quiet small">
            {count(rows.length, "ingredient")}, {count(steps, "step")}, for {item.servings}
          </p>
          {standing === "done" && (
            <p className="small">
              <Link to={`/recipes/${savedAs}`}>In your recipes</Link>
            </p>
          )}
          {standing === "photo" && <p className="small">In your recipes, but without this photo.</p>}
          {standing === "crop" && <p className="small">In your recipes. The file says which part of the photo its round picture should show.</p>}
          {standing === "namesake" && (
            <p className="small">
              You already have <Link to={`/recipes/${savedAs}`}>a recipe with this name</Link>. Tick it to save this one too.
            </p>
          )}
          {item.notes.map((note) => (
            <p className="small" key={note}>
              {note}
            </p>
          ))}
          {(item.refused ?? problem) && <p className="error small">{item.refused ?? problem}</p>}
        </div>
        {!saved && (
          <button className="btn soft" aria-expanded={open} aria-controls={id} aria-label={`${open ? "Close" : "Check"} ${name}`} onClick={() => setOpen(!open)}>
            {open ? "Close" : "Check"}
          </button>
        )}
      </div>
      {open && !saved && (
        <fieldset className="file-edit" id={id} disabled={busy}>
          <legend className="hidden">{name}</legend>
          <div className="field">
            <label htmlFor={`${id}-title`}>Name</label>
            <textarea id={`${id}-title`} rows={1} maxLength={300} value={item.title} lang={langOf(item.title)} onChange={(event) => change({ title: event.target.value.replace(/\n/g, " ") })} />
            <Stepper value={item.servings} onChange={(servings) => change({ servings })} />
            {item.sourceUrl && <p className="quiet small">From {new URL(item.sourceUrl).hostname.replace(/^www\./, "")}</p>}
          </div>
          <div className="field">
            <label htmlFor={`${id}-ingredients`}>
              Ingredients <span className="quiet">one per line</span>
            </label>
            <textarea id={`${id}-ingredients`} rows={Math.max(4, item.ingredients.split("\n").length)} value={item.ingredients} lang={langOf(item.ingredients)} onChange={(event) => change({ ingredients: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-method`}>
              Method <span className="quiet">one step per line</span>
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
