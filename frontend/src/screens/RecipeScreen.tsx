import { useEffect, useRef, useState } from "react";
import { addDays, currentWeekStart, dayName, dayNumber, dayShort, todayIndex } from "../dateUtils";
import { deleteRecipe, loadRecipe } from "../kitchen/recipes";
import { loadWeek, setDinner, useWeek } from "../kitchen/plan";
import { useKitchen, viewOf } from "../kitchen/useKitchen";
import { ApiError } from "../api/client";
import { atHome } from "../lib/aisles";
import { formatAmount } from "../lib/ingredients";
import { removePhoto, savePhoto, usePhoto } from "../lib/photos";
import { back, go } from "../lib/router";
import { cap, count, langOf, stepsOf } from "../lib/text";
import { findTimes } from "../lib/timers";
import { Loose } from "../plate/Loose";
import { DishArt, groundOf, Icon, Link, Sheet, Stepper } from "../ui/bits";
import { sizeOf } from "../ui/title";
import { toast } from "../ui/toast";

export function RecipeScreen({ id }: { id: number }) {
  const { recipes, details, pantry, dish, minutes } = useKitchen();
  const recipe = details[id];
  const [missing, setMissing] = useState(false);
  const [servings, setServings] = useState<number | null>(null);
  const [sheet, setSheet] = useState<"plan" | "more" | "delete" | null>(null);

  useEffect(() => {
    loadRecipe(id).catch((error) => setMissing(error instanceof ApiError && error.status === 404));
  }, [id]);

  if (missing || (recipes && !recipe && !recipes.some((r) => r.id === id))) {
    return (
      <main className="page">
        <h1>That recipe is gone</h1>
        <p className="quiet">It may have been deleted on another device.</p>
        <Link className="btn" to="/recipes">
          All recipes
        </Link>
      </main>
    );
  }
  if (!recipe) return <main className="page" aria-busy="true" />;

  const plate = dish(recipe);
  const eating = servings ?? recipe.servings;
  const steps = stepsOf(recipe.instructions);
  const time = minutes(id);
  const lang = langOf(`${recipe.title} ${recipe.instructions}`);

  return (
    <main className="recipe">
      <header className="recipe-hero" data-ground={groundOf(plate)}>
        <Loose foods={plate.foods ?? []} />
        <div className="hero-bar">
          <button className="round" aria-label="Back" onClick={() => back("/recipes")}>
            <Icon name="left" />
          </button>
          <button className="round" aria-label="More" onClick={() => setSheet("more")}>
            <Icon name="more" />
          </button>
        </div>
        <h1 lang={lang} data-size={sizeOf(recipe.title)}>
          {recipe.title}
        </h1>
        <p className="facts">
          {time !== null && (
            <span>
              <Icon name="clock" size={18} /> About {time} min
            </span>
          )}
          <span>{count(recipe.ingredients.length, "ingredient")}</span>
          {recipe.source_url && (
            <a href={recipe.source_url} target="_blank" rel="noreferrer">
              {recipe.source_site ?? "Original"}
            </a>
          )}
        </p>
        <div className="hero-actions">
          <Link className="btn" to={`/recipes/${id}/cook?for=${eating}`}>
            <Icon name="pot" size={20} /> Start cooking
          </Link>
          <button className="btn soft" onClick={() => setSheet("plan")}>
            <Icon name="calendar" size={20} /> Plan it
          </button>
        </div>
        <DishArt dish={plate} photoOf={id} />
      </header>

      <div className="recipe-body">
        <section className="ingredients">
          <header>
            <h2>Ingredients</h2>
            <Stepper value={eating} onChange={setServings} />
          </header>
          <ul lang={lang}>
            {recipe.ingredients.map((i) => (
              <li key={i.id}>
                <span className="amount">{formatAmount(i.quantity === null ? null : (i.quantity * eating) / recipe.servings, i.unit)}</span>
                <span>{i.name}</span>
                {atHome(pantry, i.name) && (
                  <span className="have" lang="en">
                    <Icon name="home" size={16} /> at home
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="method">
          <h2>Method</h2>
          {steps.length === 0 ? (
            <p className="quiet">
              No steps written down. <Link to={`/recipes/${id}/edit`}>Add them</Link>
            </p>
          ) : (
            <ol lang={lang}>
              {steps.map((step, i) => (
                <li key={i}>
                  <Timed text={step} />
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {sheet === "plan" && <PlanIt recipe={recipe} servings={eating} onClose={() => setSheet(null)} />}
      {sheet === "more" && (
        <Sheet label={recipe.title} onClose={() => setSheet(null)}>
          <header className="sheet-head">
            <h2 lang={lang}>{recipe.title}</h2>
          </header>
          <ul className="actions">
            <li>
              <button onClick={() => go(`/recipes/${id}/edit`)}>
                <Icon name="pencil" /> Edit recipe
              </button>
            </li>
            <PhotoActions id={id} onDone={() => setSheet(null)} />
            <li>
              <button className="danger" onClick={() => setSheet("delete")}>
                <Icon name="trash" /> Delete recipe
              </button>
            </li>
          </ul>
        </Sheet>
      )}
      {sheet === "delete" && (
        <Sheet label="Delete recipe" onClose={() => setSheet(null)}>
          <header className="sheet-head">
            <h2>Delete this recipe?</h2>
            <p>
              <span lang={lang}>{recipe.title}</span> disappears from your recipes and from every week it is planned in. This can&rsquo;t be undone.
            </p>
          </header>
          <div className="sheet-row">
            <button
              className="btn danger-btn"
              onClick={() =>
                deleteRecipe(id).then(
                  () => {
                    go("/recipes", true);
                    toast(`${recipe.title} was deleted.`);
                  },
                  () => toast("It wasn't deleted. Try again."),
                )
              }
            >
              Delete it
            </button>
            <button className="btn soft" onClick={() => setSheet(null)}>
              Keep it
            </button>
          </div>
        </Sheet>
      )}
    </main>
  );
}

/** A step with its times set in bold, the part a cook looks for. */
export function Timed({ text }: { text: string }) {
  const parts = [];
  let from = 0;
  for (const time of findTimes(text)) {
    parts.push(text.slice(from, time.start), <strong key={time.start}>{text.slice(time.start, time.end)}</strong>);
    from = time.end;
  }
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}

function PhotoActions({ id, onDone }: { id: number; onDone: () => void }) {
  const photo = usePhoto(String(id));
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <li>
        <button onClick={() => input.current?.click()}>
          <Icon name="camera" />
          <span>
            {photo ? "Change your photo" : "Add your own photo"}
            <small>Kept in this browser for now. Location data is removed.</small>
          </span>
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          aria-label="Photo of the dish"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            savePhoto(String(id), file).then(
              () => toast("Served on your own plate."),
              () => toast("That picture couldn't be read. Try a JPEG or PNG."),
            );
            onDone();
          }}
        />
      </li>
      {photo && (
        <li>
          <button
            onClick={() => {
              void removePhoto(String(id));
              onDone();
            }}
          >
            <Icon name="undo" /> Go back to the drawing
          </button>
        </li>
      )}
    </>
  );
}

/** Picks a day for a recipe, this week or next. */
function PlanIt({ recipe, servings, onClose }: { recipe: { id: number; title: string; servings: number }; servings: number; onClose: () => void }) {
  const first = currentWeekStart();
  return (
    <Sheet label="Plan this recipe" onClose={onClose}>
      <header className="sheet-head">
        <h2>Which day?</h2>
      </header>
      <WeekOfDays name="This week" week={first} from={todayIndex()} recipe={recipe} servings={servings} onClose={onClose} />
      <WeekOfDays name="Next week" week={addDays(first, 7)} from={0} recipe={recipe} servings={servings} onClose={onClose} />
    </Sheet>
  );
}

function WeekOfDays({ name, week, from, recipe, servings, onClose }: { name: string; week: string; from: number; recipe: { id: number; title: string; servings: number }; servings: number; onClose: () => void }) {
  const entries = useWeek(week);
  const kitchen = useKitchen();
  useEffect(() => {
    loadWeek(week).catch(() => {});
  }, [week]);
  const days = Array.from({ length: 7 }, (_, d) => viewOf(d, addDays(week, d), entries, kitchen)).filter((d) => d.day >= from);
  return (
    <section className="which-day">
      <h3>{name}</h3>
      <ul>
        {days.map((d) => (
          <li key={d.day}>
            <button
              data-ground={d.ground}
              onClick={() => {
                onClose();
                void setDinner(week, d.day, { recipeId: recipe.id, servingsOverride: servings === recipe.servings ? null : servings, note: null }, `${recipe.title} is on for ${dayName(d.iso)}.`);
              }}
            >
              <span className="which-label">
                {dayShort(d.iso)} {dayNumber(d.iso)}
              </span>
              <span lang={langOf(d.title)}>{d.dinner.kind === "none" ? "Free" : cap(d.title)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
