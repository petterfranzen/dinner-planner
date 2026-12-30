import { dayAndMonth, dayName, dayShort } from "../dateUtils";
import { useTexts } from "../i18n";
import { LEFTOVERS, setDinner, setDinners, swapDinners } from "../kitchen/plan";
import type { DayView } from "../kitchen/useKitchen";
import { cap } from "../lib/text";
import { DishArt, Icon, Link, Sheet, Stepper } from "../ui/bits";
import { OutArt } from "../ui/OutArt";
import { sizeOf } from "../ui/title";

interface Props {
  week: string;
  view: DayView;
  days: DayView[];
  onClose: () => void;
  onChange: () => void;
}

/** Everything that can be done with one planned dinner. */
export function DaySheet({ week, view, days, onClose, onChange }: Props) {
  const t = useTexts();
  const { dinner, title } = view;
  const day = dayName(view.iso);
  const next = days[view.day + 1];

  function serve(servings: number) {
    if (dinner.kind === "recipe") void setDinner(week, view.day, { recipeId: dinner.id, servingsOverride: servings, note: dinner.note });
  }
  /** Tomorrow eats what is left, so tonight cooks twice as much. */
  function cookDouble() {
    if (dinner.kind !== "recipe" || !next) return;
    onClose();
    void setDinners(
      week,
      [
        [next.day, { recipeId: null, servingsOverride: null, note: `${LEFTOVERS}: ${title}` }],
        [view.day, { recipeId: dinner.id, servingsOverride: dinner.servings * 2, note: dinner.note }],
      ],
      t.day.doubled(dinner.servings * 2, day, dayName(next.iso)),
    );
  }

  /** Its leftovers go with it, unless the same dish is cooked another day before them. */
  function takeOff() {
    onClose();
    const cooked = (d: DayView) => d.dinner.kind === "recipe" && d.title === title;
    const theirs = days.filter((d) => {
      if (dinner.kind !== "recipe" || d.day <= view.day || d.dinner.kind !== "leftovers" || d.dinner.detail !== title) return false;
      return !days.some((other) => other.day !== view.day && other.day < d.day && cooked(other));
    });
    if (theirs.length === 0) return void setDinner(week, view.day, null, t.day.freeAgain(day));
    const off = [view, ...theirs];
    void setDinners(week, off.map((d) => [d.day, null]), t.day.freeWithLeftovers(off.map((d) => dayName(d.iso))), "after the first");
  }

  return (
    <Sheet label={`${cap(day)}: ${title}`} onClose={onClose}>
      <header className="sheet-hero" data-ground={view.ground}>
        <div>
          <p className="quiet">{cap(day)} {dayAndMonth(view.iso)}</p>
          <h2 lang={view.lang} data-size={sizeOf(title)}>{title}</h2>
          {(dinner.kind === "leftovers" || dinner.kind === "out") && dinner.detail && <p>{dinner.title}</p>}
        </div>
        {view.dish ? <DishArt dish={view.dish} /> : dinner.kind === "out" ? <OutArt /> : <DishArt dish={{ title, foods: [] }} />}
      </header>

      {dinner.kind === "recipe" && (
        <div className="sheet-row">
          <Link className="btn" to={`/recipes/${dinner.id}?for=${dinner.servings}`}>
            {t.day.openRecipe}
          </Link>
          <Stepper value={dinner.servings} onChange={serve} />
        </div>
      )}

      <fieldset className="move">
        <legend>{t.day.move}</legend>
        <div className="move-days">
          {days.map((other) => (
            <button
              key={other.day}
              disabled={other.day === view.day}
              data-ground={other.ground}
              aria-label={`${cap(dayName(other.iso))}, ${other.title}`}
              onClick={() => {
                onClose();
                void swapDinners(week, view.day, other.day, other.dinner.kind === "none" ? t.week.moved(dayName(other.iso)) : t.week.swapped(day, dayName(other.iso)));
              }}
            >
              {cap(dayShort(other.iso))}
            </button>
          ))}
        </div>
      </fieldset>

      <ul className="actions">
        <li>
          <button onClick={onChange}>
            <Icon name="swap" /> {t.day.other}
          </button>
        </li>
        {dinner.kind === "recipe" && next && (
          <li>
            <button onClick={cookDouble}>
              <Icon name="leftovers" />
              <span>
                {t.day.cookDouble(dayName(next.iso))}
                {next.dinner.kind !== "none" && <small>{t.day.insteadOf(<span lang={next.lang}>{next.title}</span>)}</small>}
              </span>
            </button>
          </li>
        )}
        <li>
          <button onClick={takeOff}>
            <Icon name="trash" /> {t.day.takeOff}
          </button>
        </li>
      </ul>
    </Sheet>
  );
}
