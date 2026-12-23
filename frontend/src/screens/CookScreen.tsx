import { useEffect, useMemo, useRef, useState } from "react";
import { loadRecipe } from "../kitchen/recipes";
import { useKitchen } from "../kitchen/useKitchen";
import { formatAmount } from "../lib/ingredients";
import { back, go } from "../lib/router";
import { foodsIn } from "../lib/stepFoods";
import { langOf, stepsOf } from "../lib/text";
import { clock, findTimes, inWords } from "../lib/timers";
import type { Ingredient } from "../types";
import { DishArt, groundOf, Icon, Loading, Sheet } from "../ui/bits";
import { Timed } from "./RecipeScreen";

interface Timer {
  id: string;
  step: number;
  endsAt: number;
  rang: boolean;
}

/** One step at a time, readable from across the worktop, with targets for an elbow. */
export function CookScreen({ id }: { id: number }) {
  const { details, dish } = useKitchen();
  const recipe = details[id];
  const [step, setStep] = useState(0);
  const [list, setList] = useState(false);
  const [failed, setFailed] = useState(false);
  const awake = useWakeLock();
  const { timers, now, start, stop } = useTimers();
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

  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [step]);

  // The recipe's own page says what is wrong, and can try again.
  useEffect(() => {
    if (failed && !recipe) go(`/recipes/${id}`, true);
  }, [failed, recipe, id]);

  if (!recipe) return <Loading />;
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
        <button className="round" aria-label="Stop cooking" onClick={leave}>
          <Icon name="close" />
        </button>
        <ol className="cook-progress" aria-hidden="true">
          {steps.map((_, i) => (
            <li key={i} data-done={i < step || undefined} data-now={i === step || undefined} />
          ))}
        </ol>
        <button className="btn soft" onClick={() => setList(true)}>
          <Icon name="list" size={20} /> All <span className="hidden">ingredients</span>
        </button>
      </header>

      {finished ? (
        <section className="cook-done">
          <DishArt dish={plate} />
          <h1 ref={heading} tabIndex={-1}>
            Dinner is ready
          </h1>
          <p lang={lang}>{recipe.title}</p>
        </section>
      ) : (
        <section className="cook-step">
          <h1 ref={heading} tabIndex={-1}>
            Step {step + 1} <span>of {steps.length}</span>
          </h1>
          <p className="cook-text" lang={lang} data-long={text.length > 130 || undefined}>
            <Timed text={text} />
          </p>
          {findTimes(text).map((time) => {
            const key = `${step}:${time.start}`;
            const running = timers.some((t) => t.id === key);
            return running ? null : (
              <button key={key} className="btn timer-btn" onClick={() => start({ id: key, step, endsAt: Date.now() + time.seconds * 1000, rang: false })}>
                <Icon name="timer" /> Start {inWords(time.seconds)}
              </button>
            );
          })}
          {foods.length > 0 && (
            <ul className="cook-foods" aria-label="For this step" lang={lang}>
              {foods.map((food) => (
                <li key={food.id}>
                  <strong>{amount(food)}</strong> {food.name}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {timers.length > 0 && (
        <ul className="cook-timers" aria-label="Timers">
          {timers.map((timer) => {
            const left = (timer.endsAt - now) / 1000;
            return (
              <li key={timer.id} data-over={left <= 0 || undefined}>
                <button onClick={() => setStep(timer.step)}>
                  <strong>{left <= 0 ? "Time's up" : clock(left)}</strong> step {timer.step + 1}
                </button>
                <button className="round" aria-label={`Stop the timer for step ${timer.step + 1}`} onClick={() => stop(timer.id)}>
                  <Icon name="close" size={20} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <nav className="cook-nav" aria-label="Steps">
        <button aria-label="Previous step" disabled={step === 0} onClick={() => setStep(step - 1)}>
          <Icon name="left" size={32} />
        </button>
        <button className="cook-next" onClick={() => (finished ? go("/") : setStep(step + 1))}>
          {finished ? "Back to the week" : step === steps.length - 1 ? "Done" : "Next"}
          <Icon name={finished || step === steps.length - 1 ? "check" : "right"} size={28} />
        </button>
      </nav>
      <p className="cook-awake">{awake ? "The screen stays on while you cook" : "\u00a0"}</p>

      {list && (
        <Sheet label="Ingredients" onClose={() => setList(false)}>
          <header className="sheet-head">
            <h2>Ingredients</h2>
            <p className="quiet">For {servings}</p>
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

function useTimers() {
  const [timers, setTimers] = useState<Timer[]>([]);
  const [now, setNow] = useState(Date.now());
  const audio = useRef<AudioContext | null>(null);
  const any = timers.length > 0;

  useEffect(() => {
    if (!any) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, [any]);

  useEffect(() => {
    const due = timers.filter((t) => !t.rang && t.endsAt <= now);
    if (due.length === 0) return;
    setTimers((all) => all.map((t) => (due.some((d) => d.id === t.id) ? { ...t, rang: true } : t)));
    navigator.vibrate?.([300, 150, 300, 150, 300]);
    const sound = audio.current;
    if (!sound) return;
    for (let i = 0; i < 6; i++) {
      const tone = sound.createOscillator();
      const volume = sound.createGain();
      const at = sound.currentTime + i * 0.45;
      tone.frequency.value = i % 2 ? 660 : 880;
      volume.gain.setValueAtTime(0.25, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.4);
      tone.connect(volume).connect(sound.destination);
      tone.start(at);
      tone.stop(at + 0.4);
    }
  }, [now, timers]);

  useEffect(() => () => void audio.current?.close(), []);

  return {
    timers,
    now,
    start(timer: Timer) {
      // A browser only allows sound from a page after a tap: this is that tap.
      audio.current ??= new AudioContext();
      setNow(Date.now());
      setTimers((all) => [...all, timer]);
    },
    stop: (id: string) => setTimers((all) => all.filter((t) => t.id !== id)),
  };
}
