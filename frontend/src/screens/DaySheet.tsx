import { useEffect, useRef, useState } from "react";
import { addDays, currentWeekStart, dayAndMonth, dayName, dayShort, todayIndex } from "../dateUtils";
import { useTexts } from "../i18n";
import { entryOn, LEFTOVERS, leftoversOf, setDinner, setDinners, swapDinners, useWeek } from "../kitchen/plan";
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
  const entries = useWeek(week) ?? [];
  const cooked = entryOn(entries, view.day);
  const eaten = cooked ? leftoversOf(entries, cooked).map((e) => e.day_of_week) : [];
  // The days left of the week to eat it again, the next one first.
  const today = addDays(currentWeekStart(), todayIndex());
  const later = days.filter((d) => d.day > view.day && d.iso >= today && !eaten.includes(d.day));
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<number | null>(null);
  const again = later.find((d) => d.day === chosen) ?? later[0];
  const choices = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (choosing) choices.current?.scrollIntoView({ block: "nearest" });
  }, [choosing]);

  function serve(servings: number) {
    if (dinner.kind === "recipe") void setDinner(week, view.day, { recipeId: dinner.id, servingsOverride: servings, note: dinner.note });
  }
  // Twice as much for the first day of leftovers, and as much again as each day has now for one more.
  const extra = dinner.kind === "recipe" ? dinner.servings + Math.ceil(dinner.servings / (1 + eaten.length)) : 0;
  const cookExtra = (on: string) => (eaten.length > 0 ? t.day.cookMore(extra, on) : t.day.cookDouble(on));
  /** The chosen day eats what is left, so this one cooks more. */
  function cookDouble() {
    if (dinner.kind !== "recipe" || !again) return;
    onClose();
    void setDinners(
      week,
      [
        [again.day, { recipeId: null, servingsOverride: null, note: `${LEFTOVERS}: ${title}` }],
        [view.day, { recipeId: dinner.id, servingsOverride: extra, note: dinner.note }],
      ],
      t.day.doubled(extra, day, dayName(again.iso)),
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

  const instead = again && again.dinner.kind !== "none" && <small>{t.day.insteadOf(<span lang={again.lang}>{again.title}</span>)}</small>;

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
        {dinner.kind === "recipe" && again && later.length === 1 && (
          <li>
            <button onClick={cookDouble}>
              <Icon name="leftovers" />
              <span>
                {cookExtra(dayName(again.iso))}
                {instead}
              </span>
            </button>
          </li>
        )}
        {dinner.kind === "recipe" && again && later.length > 1 && (
          <li>
            <button aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
              <Icon name="leftovers" /> {eaten.length > 0 ? t.day.oneMore : t.day.double}
            </button>
            {choosing && (
              <fieldset className="again" ref={choices}>
                <legend>{t.day.leftoversWhen}</legend>
                <div className="move-days">
                  {later.map((other) => (
                    <button
                      key={other.day}
                      aria-pressed={other === again}
                      data-ground={other.ground}
                      aria-label={`${cap(dayName(other.iso))}, ${other.title}`}
                      onClick={() => setChosen(other.day)}
                    >
                      {cap(dayShort(other.iso))}
                    </button>
                  ))}
                </div>
                <div aria-live="polite">{instead}</div>
                <button className="btn" onClick={cookDouble}>{cookExtra(dayName(again.iso))}</button>
              </fieldset>
            )}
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
