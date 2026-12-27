import { useCallback, useEffect, useRef, useState } from "react";
import { addDays, dayName, dayNumber, dayShort, todayIndex } from "../dateUtils";
import { deleteRecipe, loadRecipe, setPhoto } from "../kitchen/recipes";
import { loadWeek, setDinner, useWeek } from "../kitchen/plan";
import { useKitchen, viewOf } from "../kitchen/useKitchen";
import { ApiError, isConflict } from "../api/client";
import { atHome } from "../lib/aisles";
import { formatAmount } from "../lib/ingredients";
import { readyToSend } from "../lib/photo";
import { back, go } from "../lib/router";
import { useReturn } from "../lib/useReturn";
import { cap, count, keepUnits, langOf, stepsOf } from "../lib/text";
import { findTimes } from "../lib/timers";
import { Bench, Loose } from "../plate/Loose";
import { DishArt, groundOf, Icon, Link, Loading, Sheet, Stepper, Unreachable } from "../ui/bits";
import { useThisWeek } from "../ui/useWeekNow";
import { sizeOf } from "../ui/title";
import { toast } from "../ui/toast";

export function RecipeScreen({ id }: { id: number }) {
  const { recipes, details, pantry, dish, minutes } = useKitchen();
  const recipe = details[id];
  const [failed, setFailed] = useState<"missing" | "unreachable" | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const [servings, setServings] = useState<number | null>(null);
  const [sheet, setSheet] = useState<"plan" | "more" | "delete" | null>(null);

  const load = useCallback(() => {
    setFailed(null);
    loadRecipe(id).catch((error) => setFailed(error instanceof ApiError && error.status === 404 ? "missing" : "unreachable"));
  }, [id]);
  useEffect(load, [load]);
  useReturn(load);

  if (failed === "missing" || (recipes && !recipe && !recipes.some((r) => r.id === id) && failed)) {
    return <Gone />;
  }
  if (!recipe) return failed ? <Unreachable title="The recipe can’t be opened" retry={load} /> : <Loading />;

  const plate = dish(recipe);
  const eating = servings ?? recipe.servings;
  const steps = stepsOf(recipe.instructions);
  const time = minutes(id);
  const lang = langOf(`${recipe.title} ${recipe.instructions}`);
  // The photograph is the page's picture. Without one, or if it won't load, the drawn plate is.
  const photo = recipe.photo && recipe.photo.large !== broken ? recipe.photo : null;

  return (
    <main className="recipe" data-photo={photo ? true : undefined}>
      <header className="recipe-hero" data-ground={groundOf(plate)}>
        {photo ? (
          <figure className="recipe-photo">
            <img src={photo.large} width={photo.width} height={photo.height} alt={`Photo of ${recipe.title}`} onError={() => setBroken(photo.large)} />
            {photo.credit && (
              <figcaption>
                <a href={photo.credit.url} target="_blank" rel="noreferrer">
                  Photo: {photo.credit.site}
                </a>
              </figcaption>
            )}
          </figure>
        ) : (
          <Loose foods={plate.foods ?? []} />
        )}
        <div className="hero-bar">
          <button className="round" aria-label="Back" onClick={() => back("/recipes")}>
            <Icon name="left" />
          </button>
          <button className="round" aria-label="More" onClick={() => setSheet("more")}>
            <Icon name="more" />
          </button>
        </div>
        <div className="hero-text">
          <h1 lang={lang} data-size={sizeOf(recipe.title)}>
            {recipe.title}
          </h1>
          <p className="facts">
            {time !== null && (
              <span>
                <Icon name="clock" size={18} /> About {time}&nbsp;min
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
            {steps.length > 0 && (
              <Link className="btn" to={`/recipes/${id}/cook?for=${eating}`}>
                <Icon name="pot" size={20} /> Start cooking
              </Link>
            )}
            <button className={steps.length > 0 ? "btn soft" : "btn"} onClick={() => setSheet("plan")}>
              <Icon name="calendar" size={20} /> Plan it
            </button>
          </div>
        </div>
        {!photo && <DishArt dish={plate} />}
        {recipe.photo === null && <PhotoButton id={id} className="add-photo" label="Add a photo" />}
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
            {recipe.photo && (
              <>
                <li>
                  <PhotoButton id={id} label="Change the photo" />
                </li>
                <li>
                  <button
                    onClick={() => {
                      setSheet(null);
                      setPhoto(id, null).catch(() => toast("The photo wasn't removed. Try again."));
                    }}
                  >
                    <Icon name="undo" /> Remove the photo
                  </button>
                </li>
              </>
            )}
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
                  (error) => {
                    // Someone made it better a moment ago: look before it is gone for everyone.
                    if (isConflict(error)) setSheet(null);
                    toast(isConflict(error) ? "Someone else just changed this recipe, so it wasn't deleted. Here is how it is now." : "It wasn't deleted. Try again.");
                  },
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
      <Bench foods={plate.foods ?? []} />
    </main>
  );
}

const GONE = ["morot", "citron", "vitlök", "basilika", "tomat", "champinjon"];

/** Where a recipe that no longer exists would have been. */
export function Gone() {
  return (
    <main className="page open">
      <Loose foods={GONE} places={6} />
      <h1>That recipe is gone</h1>
      <p className="quiet">It may have been deleted on another device.</p>
      <Link className="btn" to="/recipes">
        All recipes
      </Link>
    </main>
  );
}

/** A step with its times set in bold, the part a cook looks for. */
export function Timed({ text: written }: { text: string }) {
  const text = keepUnits(written);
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

/** Chooses a photo and sends it. Only offered when the server can keep one (see Recipe.photo). */
function PhotoButton({ id, label, className }: { id: number; label: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);

  async function send(file: File) {
    setSending(true);
    const photo = await readyToSend(file).catch(() => null);
    if (!photo) toast("That picture couldn't be read. Try a JPEG or PNG.");
    else
      await setPhoto(id, photo).then(
        () => toast("Your photo is on the recipe."),
        (error) => toast(error instanceof ApiError ? error.message : "The photo wasn't sent. Check the connection and try again."),
      );
    setSending(false);
  }
  return (
    <>
      <button className={className} disabled={sending} onClick={() => input.current?.click()}>
        <Icon name="camera" size={className ? 20 : 24} /> {sending ? "Sending…" : label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        aria-label="Photo of the dish"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void send(file);
        }}
      />
    </>
  );
}

/** Picks a day for a recipe, this week or next. */
function PlanIt({ recipe, servings, onClose }: { recipe: { id: number; title: string; servings: number }; servings: number; onClose: () => void }) {
  const first = useThisWeek();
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
