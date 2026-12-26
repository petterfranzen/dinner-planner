import { useEffect, useMemo, useState } from "react";
import { addDays, dayAndMonth, dayName, dayNumber, dayShort, formatWeekRange, todayIndex } from "../dateUtils";
import { ideasFor, type Idea } from "../lib/ideas";
import { count, langOf, stepsOf } from "../lib/text";
import { loadHistory, loadWeek, setDinner, swapDinners, useWeek } from "../kitchen/plan";
import { useKitchen, viewOf, type DayView } from "../kitchen/useKitchen";
import { loadShopping, useShopping } from "../kitchen/shopping";
import { Bench, Loose } from "../plate/Loose";
import { DishArt, groundOf, Icon, Link, Stepper } from "../ui/bits";
import { OutArt } from "../ui/OutArt";
import { useCarry } from "../ui/useCarry";
import { useThisWeek, useWeekOnShow } from "../ui/useWeekNow";
import { useWide } from "../ui/useWide";
import { Others } from "./Others";
import { DaySheet } from "./DaySheet";
import { PickSheet } from "./PickSheet";
import { PlanSheet } from "./PlanSheet";
import { sizeOf } from "../ui/title";

type Open = { sheet: "day" | "pick" | "plan"; day: number } | null;

export function WeekScreen() {
  const { thisWeek, week, setWeek } = useWeekOnShow();
  const [open, setOpen] = useState<Open>(null);
  const [shuffles, setShuffles] = useState<Record<number, number>>({});
  const [failed, setFailed] = useState(false);
  const wide = useWide();
  const entries = useWeek(week);
  const kitchen = useKitchen();
  const isThisWeek = week === thisWeek;
  const today = isThisWeek ? todayIndex() : week < thisWeek ? 7 : -1;

  useEffect(() => {
    const load = () =>
      loadWeek(week).then(
        () => setFailed(false),
        () => setFailed(true),
      );
    const look = () => document.visibilityState === "visible" && void load();
    void load();
    loadHistory(week).catch(() => {});
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", load);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", load);
    };
  }, [week]);

  // A sheet left open on Sunday is about a day that is now last week.
  useEffect(() => setOpen(null), [thisWeek]);

  const days = Array.from({ length: 7 }, (_, day) => viewOf(day, addDays(week, day), entries, kitchen));
  const taken = days.flatMap((d) => (d.dinner.kind === "recipe" ? [d.dinner.id] : []));

  // One suggestion per empty day, never the same dish twice in a week.
  const perhaps = useMemo(() => {
    const used = [...taken];
    const found: Record<number, Idea> = {};
    if (!kitchen.recipes || !entries) return found;
    for (const d of days) {
      if (d.dinner.kind !== "none" || d.day < today) continue;
      const nearby = days.flatMap((o) => (Math.abs(o.day - d.day) === 1 && o.recipeId ? [o.recipeId] : []));
      const idea = ideasFor(d.day, { ...kitchen, recipes: kitchen.recipes }, used, nearby, shuffles[d.day] ?? 0)[0];
      if (!idea) continue;
      found[d.day] = idea;
      used.push(idea.recipe.id);
    }
    return found;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, kitchen.recipes, kitchen.details, kitchen.pantry, kitchen.lastCooked, shuffles, week]);

  const { carry, lift, justDropped } = useCarry((from, to) => {
    const target = days[to];
    const said = target.dinner.kind === "none" ? `Moved to ${dayName(target.iso)}.` : `Swapped ${dayName(days[from].iso)} and ${dayName(target.iso)}.`;
    void swapDinners(week, from, to, said);
  });

  const open_ = (view: DayView) => !justDropped.current && setOpen({ sheet: view.dinner.kind === "none" ? "pick" : "day", day: view.day });
  const take = (view: DayView, idea: Idea) =>
    void setDinner(week, view.day, { recipeId: idea.recipe.id, servingsOverride: null, note: null }, `${idea.recipe.title} is on for ${dayName(view.iso)}.`);
  const serve = (view: DayView, servings: number) => {
    if (view.dinner.kind === "recipe") void setDinner(week, view.day, { recipeId: view.dinner.id, servingsOverride: servings, note: view.dinner.note });
  };

  const card = (view: DayView) => (
    <Day
      key={view.day}
      week={week}
      view={view}
      now={view.day === today}
      past={view.day < today}
      idea={perhaps[view.day]}
      lift={lift}
      lifted={carry?.from === view.day}
      target={carry !== null && carry.over === view.day && carry.from !== view.day}
      onOpen={() => open_(view)}
      onPick={() => setOpen({ sheet: "pick", day: view.day })}
      onTake={(idea) => take(view, idea)}
      onShuffle={() => setShuffles((s) => ({ ...s, [view.day]: (s[view.day] ?? 0) + 1 }))}
    />
  );

  const free = !entries ? 0 : days.filter((d) => d.dinner.kind === "none" && d.day >= today).length;
  const head = (
    <header className="week-head">
      <div>
        <h2>{isThisWeek ? "This week" : week === addDays(thisWeek, 7) ? "Next week" : week < thisWeek ? "Looking back" : "Later on"}</h2>
        <p className="quiet">{formatWeekRange(week, addDays(week, 6))}</p>
      </div>
      <div className="week-tools">
        {free > 0 && (
          <button className="btn soft" aria-label="Give me ideas" onClick={() => setOpen({ sheet: "plan", day: 0 })}>
            <Icon name="idea" size={20} />
            <span className="wide-only">Give me ideas</span>
            <span className="phone-only">Ideas</span>
          </button>
        )}
        {!isThisWeek && (
          <button className="btn soft" onClick={() => setWeek(thisWeek)}>
            Today
          </button>
        )}
        <div className="week-turn">
          <button className="round" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>
            <Icon name="left" />
          </button>
          <button className="round" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>
            <Icon name="right" />
          </button>
        </div>
      </div>
    </header>
  );

  const carried = carry && days[carry.from];
  return (
    <main className="week" data-this-week={isThisWeek || undefined}>
      {!isThisWeek && <h1 className="hidden">Week of {dayAndMonth(week)}</h1>}
      {failed && !entries && (
        <p className="notice" role="alert">
          The week couldn&rsquo;t be loaded. <button onClick={() => loadWeek(week).then(() => setFailed(false), () => {})}>Try again</button>
        </p>
      )}
      {isThisWeek && entries && (
        <Tonight
          week={week}
          view={days[today]}
          idea={perhaps[today]}
          onOpen={() => open_(days[today])}
          onPick={() => setOpen({ sheet: "pick", day: today })}
          onTake={(idea) => take(days[today], idea)}
          onServings={(servings) => serve(days[today], servings)}
        />
      )}
      {!entries && !failed && (
        <p className={isThisWeek ? "none loading tonight-wait" : "none loading"} role="status">
          Loading the week…
        </p>
      )}
      {head}
      {/* On a phone tonight has just been shown, and the days behind us come last. */}
      {entries && <ol className="days">{(wide ? days : days.filter((d) => d.day > today)).map(card)}</ol>}
      {/* Not before the days, which would push it down as they arrive. */}
      {(entries || failed) && <ToShop week={week} />}
      {!wide && entries && isThisWeek && today > 0 && (
        <section className="earlier">
          <h2>Earlier this week</h2>
          <ol className="days">{days.filter((d) => d.day < today).map(card)}</ol>
        </section>
      )}

      {carry && carried && (
        <div className="ghost" ref={(el) => el?.style.setProperty("transform", `translate(${carry.x}px, ${carry.y}px)`)} aria-hidden="true">
          {carried.dish ? <DishArt dish={carried.dish} /> : <OutArt />}
        </div>
      )}
      {open?.sheet === "day" && (
        <DaySheet
          week={week}
          view={days[open.day]}
          days={days}
          onClose={() => setOpen(null)}
          onChange={() => setOpen({ sheet: "pick", day: open.day })}
        />
      )}
      {open?.sheet === "pick" && <PickSheet week={week} view={days[open.day]} days={days} onClose={() => setOpen(null)} />}
      {open?.sheet === "plan" && <PlanSheet week={week} days={days} from={Math.max(0, today)} onClose={() => setOpen(null)} />}
      {(entries || failed) && <Bench from={0} />}
    </main>
  );
}

/** The line under a dinner's name. */
function factsOf({ dinner }: DayView, time: number | null): string {
  if (dinner.kind === "recipe") return [time !== null && `About ${time}\u00a0min`, `for ${dinner.servings}`, dinner.note].filter(Boolean).join(", ");
  if (dinner.kind === "leftovers" && dinner.detail) return "Leftovers";
  if (dinner.kind === "out" && dinner.detail) return "Eating out";
  return "";
}

const artOf = (view: DayView) =>
  view.dish ? (
    <DishArt dish={view.dish} />
  ) : view.dinner.kind === "out" ? (
    <OutArt />
  ) : view.dinner.kind === "none" ? null : (
    <DishArt dish={{ title: view.title, foods: [] }} />
  );

interface TonightProps {
  week: string;
  view: DayView;
  idea?: Idea;
  onOpen: () => void;
  onPick: () => void;
  onTake: (idea: Idea) => void;
  onServings: (servings: number) => void;
}

function Tonight({ view, week, idea, onOpen, onPick, onTake, onServings }: TonightProps) {
  const { minutes, details, dish: dishFor } = useKitchen();
  const { dinner, iso } = view;
  const empty = dinner.kind === "none";
  const dish = view.dish ?? (empty && idea ? dishFor(idea.recipe) : null);
  const title = empty && idea ? `${idea.recipe.title}?` : view.title;
  const time = dinner.kind === "recipe" ? minutes(dinner.id) : null;
  const recipe = dinner.kind === "recipe" ? details[dinner.id] : undefined;
  const noSteps = recipe !== undefined && stepsOf(recipe.instructions).length === 0;
  return (
    <section className="tonight" data-ground={dish ? groundOf(dish) : view.ground} data-day={view.day}>
      <Loose foods={dish?.foods ?? NOTHING} />
      <div className="tonight-text">
        <p className="hand">{empty && idea ? "Tonight, perhaps" : "Tonight"}</p>
        <h1 lang={langOf(title)} data-size={sizeOf(title)}>
          {title}
        </h1>
        <p className="facts">
          {dayName(iso)} {dayAndMonth(iso)}
          {time !== null && `, about ${time}\u00a0min`}
          {dinner.kind === "recipe" && <span className="phone-only">, for {dinner.servings}</span>}
          {dinner.kind === "recipe" && dinner.note && `, ${dinner.note}`}
          {empty && idea && `. ${idea.reason}`}
        </p>
        <div className="tonight-actions">
          {empty ? (
            <>
              {idea && (
                <button className="btn" onClick={() => onTake(idea)}>
                  Yes, that
                </button>
              )}
              <button className={idea ? "btn soft" : "btn"} onClick={onPick}>
                Choose a dinner
              </button>
            </>
          ) : (
            <>
              {dinner.kind === "recipe" && (
                <>
                  <Link className="btn" to={noSteps ? `/recipes/${dinner.id}` : `/recipes/${dinner.id}/cook?for=${dinner.servings}`}>
                    {noSteps ? "See the recipe" : "Start cooking"}
                  </Link>
                  <Stepper value={dinner.servings} onChange={onServings} />
                </>
              )}
              <button className="btn soft change" onClick={onOpen}>
                <Icon name="more" />
                <span>Change</span>
              </button>
            </>
          )}
        </div>
        <Others view={view} week={week} />
      </div>
      <div className="tonight-art">
        {dinner.kind === "recipe" ? (
          <Link to={`/recipes/${dinner.id}`} aria-label={`Recipe: ${view.title}`}>
            {artOf(view)}
          </Link>
        ) : empty && dish ? (
          <DishArt dish={dish} />
        ) : (
          artOf(view)
        )}
      </div>
    </section>
  );
}
const NOTHING: string[] = [];

interface DayProps {
  week: string;
  view: DayView;
  now: boolean;
  past: boolean;
  idea?: Idea;
  lift: ReturnType<typeof useCarry>["lift"];
  lifted: boolean;
  target: boolean;
  onOpen: () => void;
  onPick: () => void;
  onTake: (idea: Idea) => void;
  onShuffle: () => void;
}

function Day({ view, week, now, past, idea, lift, lifted, target, onOpen, onPick, onTake, onShuffle }: DayProps) {
  const { minutes, dish: dishFor } = useKitchen();
  const { dinner, iso, title } = view;
  const facts = factsOf(view, dinner.kind === "recipe" ? minutes(dinner.id) : null);
  const empty = dinner.kind === "none";
  const suggested = empty && idea && !past ? idea : null;
  const label = (
    <p className="day-label">
      <strong>{now ? "Tonight" : dayShort(iso)}</strong> <span>{dayNumber(iso)}</span>
    </p>
  );
  const flags = { "data-day": view.day, "data-now": now || undefined, "data-past": past || undefined, "data-target": target || undefined };

  if (empty) {
    return (
      <li className="day" data-empty {...flags}>
        {label}
        <div className="day-text">
          {suggested ? (
            <>
              <p className="facts">Free. How about</p>
              <h3 data-size={sizeOf(suggested.recipe.title)} lang={langOf(suggested.recipe.title)}>
                {suggested.recipe.title}?
              </h3>
              <p className="facts">{suggested.reason}</p>
            </>
          ) : (
            <p className="facts">{past ? "Nothing was planned" : "Free"}</p>
          )}
          <Others view={view} week={week} />
          {!past && (
            <div className="day-actions">
              {suggested && (
                <>
                  <button className="btn" onClick={() => onTake(suggested)}>
                    Yes
                  </button>
                  <button className="round" aria-label={`Another idea for ${dayName(iso)}`} onClick={onShuffle}>
                    <Icon name="shuffle" size={20} />
                  </button>
                </>
              )}
              <button className={suggested ? "text-btn" : "btn soft"} onClick={onPick}>
                Choose
              </button>
            </div>
          )}
        </div>
        <div className="day-art">{suggested && <DishArt dish={dishFor(suggested.recipe)} className="faint" />}</div>
      </li>
    );
  }
  return (
    <li className="day" data-lifted={lifted || undefined} {...flags} {...lift(view.day, true)}>
      {label}
      <div className="day-text">
        <h3 data-size={sizeOf(title)} lang={langOf(title)}>
          <button className="day-open" onClick={onOpen} aria-label={`${dayName(iso)}: ${title}${facts ? `, ${facts}` : ""}. Change`}>
            {title}
          </button>
        </h3>
        {facts && <p className="facts">{facts}</p>}
        <Others view={view} week={week} />
      </div>
      <div className="day-art">{artOf(view)}</div>
      {!past && (
        <span className="grip" {...lift(view.day)} aria-hidden="true">
          <Icon name="grip" />
        </span>
      )}
    </li>
  );
}

function ToShop({ week }: { week: string }) {
  const { rows, ticked, home } = useShopping(week);
  const thisWeek = useThisWeek();
  useEffect(() => {
    loadShopping(week).catch(() => {});
  }, [week]);
  // The plan changes what there is to buy.
  const entries = useWeek(week);
  useEffect(() => {
    if (entries) loadShopping(week).catch(() => {});
  }, [entries, week]);
  if (!rows || rows.length === 0) return null;
  const left = rows.filter((row) => !ticked(row) && !home(row));
  // This week goes unnamed, so that the page opened again on Monday is about the new one.
  return (
    <Link to={week === thisWeek ? "/shopping" : `/shopping?week=${week}`} className="to-shop">
      <Icon name="basket" size={28} />
      <span>
        <strong>{left.length === 0 ? "Everything is bought" : `${count(left.length, "thing")} to buy`}</strong>
        {left.length > 0 && (
          <span className="to-shop-list">
            {left
              .slice(0, 7)
              .map((row) => row.name)
              .join(", ")}
            {left.length > 7 && " and more"}
          </span>
        )}
      </span>
      <Icon name="arrow" />
    </Link>
  );
}

