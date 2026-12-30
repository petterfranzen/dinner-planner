import { useCallback, useEffect, useState } from "react";
import { addDays, currentWeekStart, dayAndMonth, dayName, dayNumber, dayShort, todayIndex } from "../dateUtils";
import { texts, useLang, useTexts } from "../i18n";
import { deleteRecipe, loadRecipe, setPhoto } from "../kitchen/recipes";
import { othersIn, useHousehold } from "../kitchen/household";
import { loadWeek, setDinner, useWeek } from "../kitchen/plan";
import { useKitchen, viewOf } from "../kitchen/useKitchen";
import { api, ApiError, isConflict } from "../api/client";
import { atHome } from "../lib/aisles";
import { formatAmount } from "../lib/ingredients";
import { back, go } from "../lib/router";
import { useReturn } from "../lib/useReturn";
import { cap, keepUnits, langOf, stepsOf } from "../lib/text";
import { findTimes } from "../lib/timers";
import { Bench, Loose } from "../plate/Loose";
import { DishArt, groundOf, Icon, Link, Loading, Sheet, Stepper, Unreachable } from "../ui/bits";
import { PhotoButton } from "../ui/photo";
import { useThisWeek } from "../ui/useWeekNow";
import { askedServings } from "../ui/servings";
import { sizeOf } from "../ui/title";
import { toast } from "../ui/toast";

type Meals = Awaited<ReturnType<typeof api.plannedFor>>["meals"];

/** The coming meals that lose their dish with the recipe. null = being looked up. */
function useLosing(id: number, asked: boolean): Meals | "unknown" | null {
  const [losing, setLosing] = useState<Meals | "unknown" | null>(null);
  useEffect(() => {
    if (!asked) return;
    let here = true;
    setLosing(null);
    api.plannedFor(id, addDays(currentWeekStart(), todayIndex())).then(
      ({ meals }) => here && setLosing(meals),
      () => here && setLosing("unknown"),
    );
    return () => {
      here = false;
    };
  }, [id, asked]);
  return losing;
}

const MOST_DAYS = 6;

function Losing({ meals }: { meals: Meals }) {
  const t = useTexts();
  const shown = meals.length > MOST_DAYS + 1 ? meals.slice(0, MOST_DAYS) : meals;
  return (
    <>
      <p>{t.recipe.removeFrom}</p>
      <ul>
        {shown.map(({ date, mealType }) => (
          <li key={date + mealType}>{t.recipe.removeDay(`${cap(dayName(date))} ${dayAndMonth(date)}`, mealType === "dinner" ? null : t.week.meals[mealType])}</li>
        ))}
        {shown.length < meals.length && <li>{t.recipe.removeMore(meals.length - shown.length)}</li>}
      </ul>
    </>
  );
}

export function RecipeScreen({ id, signedIn }: { id: number; signedIn: boolean }) {
  const t = useTexts();
  const appLang = useLang();
  const { recipes, details, pantry, dish, minutes } = useKitchen();
  const recipe = details[id];
  const [failed, setFailed] = useState<"missing" | "unreachable" | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const [servings, setServings] = useState(askedServings);
  const [sheet, setSheet] = useState<"plan" | "more" | "delete" | null>(null);

  const losing = useLosing(id, sheet === "delete");
  const { household } = useHousehold(signedIn && sheet === "delete");
  const others = household ? othersIn(household) : [];

  const load = useCallback(() => {
    setFailed(null);
    loadRecipe(id).catch((error) => setFailed(error instanceof ApiError && error.status === 404 ? "missing" : "unreachable"));
  }, [id]);
  useEffect(load, [load]);
  useReturn(load);

  if (failed === "missing" || (recipes && !recipe && !recipes.some((r) => r.id === id) && failed)) {
    return <Gone />;
  }
  if (!recipe) return failed ? <Unreachable title={t.recipe.cantOpen} retry={load} /> : <Loading />;

  const plate = dish(recipe);
  const eating = servings ?? recipe.servings;
  const steps = stepsOf(recipe.instructions);
  const time = minutes(id);
  const lang = langOf(`${recipe.title} ${recipe.instructions}`);
  // The photograph is the page's picture. Without one, or if it won't load, the plate is.
  const photo = recipe.photo && recipe.photo.large !== broken ? recipe.photo : null;

  return (
    <main className="recipe" data-photo={photo ? true : undefined}>
      <header className="recipe-hero" data-ground={groundOf(plate)}>
        {photo ? (
          <figure className="recipe-photo">
            <img src={photo.large} width={photo.width} height={photo.height} alt={t.recipe.photoOf(recipe.title)} onError={() => setBroken(photo.large)} />
            {photo.credit && (
              <figcaption>
                <a href={photo.credit.url} target="_blank" rel="noreferrer">
                  {t.recipe.photoFrom(photo.credit.site)}
                </a>
              </figcaption>
            )}
          </figure>
        ) : (
          <Loose foods={plate.foods ?? []} />
        )}
        <div className="hero-bar">
          <button className="round" aria-label={t.recipe.back} onClick={() => back("/recipes")}>
            <Icon name="left" />
          </button>
          <button className="round" aria-label={t.recipe.more} onClick={() => setSheet("more")}>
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
                <Icon name="clock" size={18} /> {t.week.about(time)}
              </span>
            )}
            <span>{t.count.ingredients(recipe.ingredients.length)}</span>
            {recipe.source_url && (
              <a href={recipe.source_url} target="_blank" rel="noreferrer">
                {recipe.source_site ?? t.recipe.original}
              </a>
            )}
          </p>
          <div className="hero-actions">
            {steps.length > 0 && (
              <Link className="btn" to={`/recipes/${id}/cook?for=${eating}`}>
                <Icon name="pot" size={20} /> {t.week.cook}
              </Link>
            )}
            <button className={steps.length > 0 ? "btn soft" : "btn"} onClick={() => setSheet("plan")}>
              <Icon name="calendar" size={20} /> {t.recipe.planIt}
            </button>
          </div>
        </div>
        {!photo && <DishArt dish={plate} />}
        {recipe.photo === null && <PhotoButton className="add-photo" label={t.recipe.addPhoto} onPhoto={(file) => sendPhoto(id, file)} />}
      </header>

      <div className="recipe-body">
        <section className="ingredients">
          <header>
            <h2>{t.recipe.ingredients}</h2>
            <Stepper
              value={eating}
              onChange={(people) => {
                setServings(people);
                // Kept in the address, so it is still there after cooking or a reload.
                history.replaceState(history.state, "", `/recipes/${id}?for=${people}`);
              }}
            />
          </header>
          <ul lang={lang}>
            {recipe.ingredients.map((i) => (
              <li key={i.id}>
                <span className="amount">{formatAmount(i.quantity === null ? null : (i.quantity * eating) / recipe.servings, i.unit)}</span>
                <span>{i.name}</span>
                {atHome(pantry, i.name) && (
                  <span className="have" lang={appLang}>
                    <Icon name="home" size={16} /> {t.recipe.atHome}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="method">
          <h2>{t.recipe.method}</h2>
          {steps.length === 0 ? (
            <p className="quiet">
              {t.recipe.noSteps} <Link to={`/recipes/${id}/edit`}>{t.recipe.addThem}</Link>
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
                <Icon name="pencil" /> {t.recipe.edit}
              </button>
            </li>
            {recipe.photo && (
              <li>
                <PhotoButton label={t.recipe.changePhoto} onPhoto={(file) => sendPhoto(id, file)} />
              </li>
            )}
            <li>
              <button className="danger" onClick={() => setSheet("delete")}>
                <Icon name="trash" /> {t.recipe.remove}
              </button>
            </li>
          </ul>
        </Sheet>
      )}
      {sheet === "delete" && (
        <Sheet label={t.recipe.remove} onClose={() => setSheet(null)}>
          <header className="sheet-head">
            <h2>{t.recipe.removeTitle}</h2>
            <p>
              {t.recipe.removeLead(<span lang={lang}>{recipe.title}</span>)}
              {others.length > 0 && ` ${t.recipe.removeForAll(others)}`}
            </p>
            <div className="losing" aria-live="polite">
              {losing === "unknown" && <p>{t.recipe.removeFromUnknown}</p>}
              {Array.isArray(losing) && (losing.length > 0 ? <Losing meals={losing} /> : <p>{t.recipe.removeFromNone}</p>)}
            </div>
          </header>
          <div className="sheet-row">
            <button
              className="btn danger-btn"
              disabled={losing === null}
              onClick={() =>
                deleteRecipe(id).then(
                  () => {
                    go("/recipes", true);
                    toast(texts().recipe.removed(recipe.title));
                  },
                  (error) => {
                    // Someone made it better a moment ago: look before it is gone for everyone.
                    if (isConflict(error)) setSheet(null);
                    toast(isConflict(error) ? texts().recipe.changedMeanwhile : texts().recipe.notRemoved);
                  },
                )
              }
            >
              {t.recipe.removeYes}
            </button>
            <button className="btn soft" onClick={() => setSheet(null)}>
              {t.recipe.removeNo}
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
  const { recipe: say } = useTexts();
  return (
    <main className="page open">
      <Loose foods={GONE} places={6} />
      <h1>{say.gone}</h1>
      <p className="quiet">{say.goneLead}</p>
      <Link className="btn" to="/recipes">
        {say.all}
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

/** Says how it went, so that a photo can be sent from anywhere. */
export const sendPhoto = (id: number, photo: Blob): Promise<void> =>
  setPhoto(id, photo).then(
    () => toast(texts().recipe.photoIsOn),
    (error) => toast(error instanceof ApiError ? error.message : texts().recipe.photoNotSent, { label: texts().common.tryAgain, run: () => void sendPhoto(id, photo) }),
  );

/** Picks a day for a recipe, this week or next. */
function PlanIt({ recipe, servings, onClose }: { recipe: { id: number; title: string; servings: number }; servings: number; onClose: () => void }) {
  const t = useTexts();
  const first = useThisWeek();
  return (
    <Sheet label={t.recipe.planLabel} onClose={onClose}>
      <header className="sheet-head">
        <h2>{t.recipe.whichDay}</h2>
      </header>
      <WeekOfDays name={t.week.thisWeek} week={first} from={todayIndex()} recipe={recipe} servings={servings} onClose={onClose} />
      <WeekOfDays name={t.week.nextWeek} week={addDays(first, 7)} from={0} recipe={recipe} servings={servings} onClose={onClose} />
    </Sheet>
  );
}

function WeekOfDays({ name, week, from, recipe, servings, onClose }: { name: string; week: string; from: number; recipe: { id: number; title: string; servings: number }; servings: number; onClose: () => void }) {
  const t = useTexts();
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
                void setDinner(week, d.day, { recipeId: recipe.id, servingsOverride: servings === recipe.servings ? null : servings, note: null }, t.week.isOn(recipe.title, dayName(d.iso)));
              }}
            >
              <span className="which-label">
                {cap(dayShort(d.iso))} {dayNumber(d.iso)}
              </span>
              <span lang={d.lang}>{d.dinner.kind === "none" ? t.week.free : cap(d.title)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
