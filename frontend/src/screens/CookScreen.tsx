import { Loose } from "../plate/Loose";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTexts } from "../i18n";
import { loadRecipe } from "../kitchen/recipes";
import { startTimer, stopTimer, useTimers } from "../kitchen/timers";
import { useKitchen } from "../kitchen/useKitchen";
import { formatAmount } from "../lib/ingredients";
import { back, go } from "../lib/router";
import { foodsIn } from "../lib/stepFoods";
import { langOf, stepsOf } from "../lib/text";
import { clock, findTimes, inWords } from "../lib/timers";
import type { Ingredient } from "../types";
import { DishArt, groundOf, Icon, Loading, Sheet } from "../ui/bits";
import { Timed } from "./RecipeScreen";

/** One step at a time, readable from across the worktop, with targets for an elbow. */
export function CookScreen({ id }: { id: number }) {
  const t = useTexts();
  const { details, dish } = useKitchen();
  const recipe = details[id];
  const [step, setStep] = useState(() => Math.max(0, Math.floor(Number(new URLSearchParams(location.search).get("step"))) - 1 || 0));
  const [list, setList] = useState(false);
  const [failed, setFailed] = useState(false);
  const awake = useWakeLock();
  const { timers, now } = useTimers();
  const leave = () => back(`/recipes/${id}`);
  const steps = useMemo(() => stepsOf(recipe?.instructions ?? ""), [recipe]);

  useEffect(() => {
    loadRecipe(id).catch(() => setFailed(true));
  }, [id]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "ArrowRight") setStep((s) => Math.min(steps.length, s + 1));
      if (event.key === "ArrowLeft") setStep((s) => Math.max(0, s - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [steps.length]);

  // Kept in the address, so a phone that reloads the page opens it where you were.
  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set("step", String(step + 1));
    history.replaceState(history.state, "", url);
  }, [step]);

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [step]);

  // The recipe's own page says what is wrong, and can try again. It also says so when there are no steps.
  const nothing = recipe ? steps.length === 0 : failed;
  useEffect(() => {
    if (nothing) go(`/recipes/${id}`, true);
  }, [nothing, id]);

  if (!recipe || nothing) return <Loading />;
  const asked = Number(new URLSearchParams(location.search).get("for"));
  const servings = asked > 0 ? asked : recipe.servings;
  const amount = (i: Ingredient) => formatAmount(i.quantity === null ? null : (i.quantity * servings) / recipe.servings, i.unit);
  const plate = dish(recipe);
  const lang = langOf(`${recipe.title} ${recipe.instructions}`);
  const finished = step >= steps.length;
  const text = steps[step] ?? "";
  const foods = foodsIn(text, recipe.ingredients);

  return (
    <main className="cook" data-ground={groundOf(plate)}>
      <header className="cook-bar">
        <button className="round" aria-label={t.cook.stop} onClick={leave}>
          <Icon name="close" />
        </button>
        <ol className="cook-progress" aria-hidden="true">
          {steps.map((_, i) => (
            <li key={i} data-done={i < step || undefined} data-now={i === step || undefined} />
          ))}
        </ol>
        <button className="btn soft" onClick={() => setList(true)}>
          <Icon name="list" size={20} /> {t.cook.all((text) => <span className="hidden">{text}</span>)}
        </button>
      </header>

      {finished ? (
        <section className="cook-done">
          <Loose foods={plate.foods ?? []} places={8} />
          <DishArt dish={plate} />
          <h1 ref={heading} tabIndex={-1}>
            {t.cook.ready}
          </h1>
          <p lang={lang}>{recipe.title}</p>
        </section>
      ) : (
        <section className="cook-step">
          <h1 ref={heading} tabIndex={-1}>
            {t.cook.step(step + 1, steps.length, (text) => <span>{text}</span>)}
          </h1>
          <p className="cook-text" lang={lang} data-long={text.length > 130 || undefined}>
            <Timed text={text} />
          </p>
          {findTimes(text).map((time) => {
            const key = `${id}:${step}:${time.start}`;
            const running = timers.some((timer) => timer.id === key);
            return running ? null : (
              <button key={key} className="btn timer-btn" onClick={() => startTimer({ id: key, recipe: id, title: recipe.title, servings, step, endsAt: Date.now() + time.seconds * 1000 })}>
                <Icon name="timer" /> {t.cook.start(inWords(time.seconds))}
              </button>
            );
          })}
          {foods.length > 0 && (
            <ul className="cook-foods" aria-label={t.cook.forStep} lang={lang}>
              {foods.map((food) => (
                <li key={food.id}>
                  <strong>{amount(food)}</strong> <span>{food.name}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {timers.length > 0 && (
        <ul className="cook-timers" aria-label={t.cook.timers}>
          {timers.map((timer) => {
            const left = (timer.endsAt - now) / 1000;
            const other = timer.recipe !== id;
            const name = t.cook.timerFor(other ? timer.title : null, timer.step + 1);
            return (
              <li key={timer.id} data-over={left <= 0 || undefined}>
                <button onClick={() => (other ? go(`/recipes/${timer.recipe}/cook?for=${timer.servings}&step=${timer.step + 1}`) : setStep(timer.step))}>
                  <strong>{left <= 0 ? t.timers.over : clock(left)}</strong> {name}
                </button>
                <button className="round" aria-label={t.cook.stopTimer(name)} onClick={() => stopTimer(timer.id)}>
                  <Icon name="close" size={20} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <nav className="cook-nav" aria-label={t.cook.steps}>
        <button aria-label={t.cook.previous} disabled={step === 0} onClick={() => setStep(step - 1)}>
          <Icon name="left" size={32} />
        </button>
        <button className="cook-next" data-finished={finished || undefined} onClick={() => (finished ? go("/") : setStep(step + 1))}>
          {finished ? t.cook.toWeek : step === steps.length - 1 ? t.cook.done : t.cook.next}
          <Icon name={finished || step === steps.length - 1 ? "check" : "right"} size={28} />
        </button>
      </nav>
      <p className="cook-awake">{awake ? t.cook.awake : "\u00a0"}</p>

      {list && (
        <Sheet label={t.recipe.ingredients} onClose={() => setList(false)}>
          <header className="sheet-head">
            <h2>{t.recipe.ingredients}</h2>
            <p className="quiet">{t.recipes.serves(servings)}</p>
          </header>
          <ul className="amounts" lang={lang}>
            {recipe.ingredients.map((i) => (
              <li key={i.id}>
                <span className="amount">{amount(i)}</span>
                <span>{i.name}</span>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </main>
  );
}

/** Keeps the screen on; the browser lets go when the app is hidden, so it is asked again on return. */
function useWakeLock(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const got = await navigator.wakeLock?.request("screen");
        if (!got) return;
        if (gone) return void got.release();
        lock = got;
        setHeld(true);
        got.addEventListener("release", () => setHeld(false));
      } catch {
        // Low battery or not supported: the text on screen simply doesn't promise it.
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, []);
  return held;
}
