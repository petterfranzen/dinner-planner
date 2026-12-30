import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import { addDays, currentWeekStart, formatWeekRange } from "../dateUtils";
import { texts, useTexts } from "../i18n";
import { loadWeek, useWeek } from "../kitchen/plan";
import { addItem, inOrder, loadShopping, removeItem, setTick, toggleHome, useBoughtBefore, useShopping, type ShopRow } from "../kitchen/shopping";
import { AISLES } from "../lib/aisles";
import { copyText } from "../lib/copy";
import { autoRetryDelay } from "../lib/retry";
import { shortTitle, useDishesFor, useFoodUses } from "../kitchen/uses";
import { cap, langOf } from "../lib/text";
import { Loose } from "../plate/Loose";
import { Icon, Link, Sheet } from "../ui/bits";
import { Steady } from "../ui/Steady";
import { toast } from "../ui/toast";
import { useWeekOnShow } from "../ui/useWeekNow";
import type { About } from "../types";

/** Long words in boxes of their own: the amount goes below before one is broken, and a hyphen comes only when the word is wider than the row. */
const wholeWords = (text: string) => text.split(/(\S{8,})/).map((part, i) => (i % 2 ? <span key={i} className="whole">{part}</span> : part));

/** Long enough to tick the next thing, short enough to see the row go. */
const PAUSE = 1500;

export function ShoppingScreen() {
  const t = useTexts();
  const { thisWeek, week, setWeek } = useWeekOnShow(() => {
    const asked = new URLSearchParams(location.search).get("week");
    return asked && /^\d{4}-\d\d-\d\d$/.test(asked) ? asked : currentWeekStart();
  });
  const [checking, setChecking] = useState(false);
  const [trouble, setTrouble] = useState<"offline" | "failed" | null>(null);
  const offline = trouble === "offline";
  const [tries, setTries] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [sending, setSending] = useState(false);
  const [line, setLine] = useState("");
  const { rows, ticked, partly, home } = useShopping(week);
  const boughtBefore = useBoughtBefore(week);
  const uses = useFoodUses(week);
  const dishesFor = useDishesFor(week);
  const entries = useWeek(week);
  /** Rows just pressed, as they were before. They stay put until the person pauses, or a quick second press would hit another row. */
  const [held, setHeld] = useState<Record<string, { inBasket: boolean; partly: string; row: ShopRow }>>({});
  useEffect(() => {
    if (Object.keys(held).length === 0) return;
    const timer = setTimeout(() => setHeld({}), PAUSE);
    return () => clearTimeout(timer);
  }, [held]);
  // A row pressed on one week's list is nothing to the other week.
  useEffect(() => setHeld({}), [week]);

  useEffect(() => {
    let stopped = false;
    let retried = false;
    let timer: number | undefined;
    setWaiting(false);
    // The names of the dishes come from the week.
    const get = () => {
      loadWeek(week).catch(() => {});
      return loadShopping(week);
    };
    const load = () =>
      get().then(
        () => {
          if (stopped) return;
          setTrouble(null);
          setWaiting(false);
        },
        (error) => {
          if (stopped) return;
          setTrouble(error instanceof ApiError ? "failed" : "offline");
          // Asked once already by itself: leave it to the person now.
          if (retried) return setWaiting(false);
          const wait = autoRetryDelay(error);
          if (wait === null) return setWaiting(false);
          retried = true;
          setWaiting(true);
          timer = window.setTimeout(() => {
            if (!stopped) void load();
          }, wait);
        },
      );
    void load();
    // For what was bought to a dinner that has been moved here. The list does without it.
    loadShopping(addDays(week, -7)).catch(() => {});
    // Someone else in the household may be in the same shop, or at home changing the plan.
    const others = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) void get().catch(() => {});
    }, 20_000);
    const lost = () => setTrouble("offline");
    const look = () => document.visibilityState === "visible" && void load();
    window.addEventListener("online", load);
    window.addEventListener("offline", lost);
    document.addEventListener("visibilitychange", look);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(others);
      window.removeEventListener("online", load);
      window.removeEventListener("offline", lost);
      document.removeEventListener("visibilitychange", look);
    };
  }, [week, tries]);

  // What was bought for nothing planned has no row of its own once it is unticked, but stays put as the others do.
  const leaving = rows ? Object.values(held).flatMap(({ row }) => (row.spare && !rows.some((other) => other.key === row.key) ? [row] : [])) : [];
  const all = [...(rows ?? []), ...leaving].sort(inOrder);
  /** Something to buy, or bought, for what is planned now. */
  const needed = all.some((row) => !row.spare);
  const inStore = all.filter((row) => !home(row));
  const left = inStore.filter((row) => !row.spare && !ticked(row));
  const inBasket = (row: ShopRow) => held[row.key]?.inBasket ?? ticked(row);
  const had = (row: ShopRow) => held[row.key]?.partly ?? partly(row);
  const basket = inStore.filter(inBasket);
  const press = (row: ShopRow) => {
    setHeld({ ...held, [row.key]: { inBasket: inBasket(row), partly: had(row), row } });
    setTick(week, row, !ticked(row), dishesFor(row.key));
  };
  const atHome = all.filter(home);
  const listed = checking ? all.filter((row) => !row.own && !row.spare) : inStore.filter((row) => !inBasket(row));

  // One word alone rarely tells: "palsternackor" has no å, ä or ö.
  const lang = langOf(all.map((item) => item.name).join(" "));

  /** Why something is in the basket that the list doesn't ask for. */
  const spareNote = ({ dishes }: About) => {
    const gone = dishes.filter(({ id }) => !entries?.some((entry) => entry.recipe_id === id));
    return gone.length > 0 ? t.shopping.boughtFor(gone.map(({ title }) => shortTitle(title))) : t.shopping.notNeeded;
  };

  /** What is in the basket already, here or on the list of the week before. */
  const alreadyNote = (item: ShopRow) => {
    if (had(item)) return t.shopping.alreadyIn(had(item));
    const before = boughtBefore(item);
    if (!before?.spare) return "";
    const here = before.spare.about.dishes.filter(({ id }) => entries?.some((entry) => entry.recipe_id === id));
    return t.shopping.boughtBefore(here.map(({ title }) => shortTitle(title)), before.amount);
  };

  const row = (item: ShopRow, on: boolean, press: () => void) => (
    <li key={item.key} data-on={on || undefined}>
      <button role="checkbox" aria-checked={on} onClick={press}>
        <span className="item-words">
          <span className="item-name">
            <span lang={lang}>{wholeWords(cap(item.name))}</span>
            {!(checking ? on : inBasket(item)) && uses(item.name) && <small lang={langOf(uses(item.name))}>{wholeWords(uses(item.name))}</small>}
            {!(checking ? on : inBasket(item)) && alreadyNote(item) && <small>{alreadyNote(item)}</small>}
            {item.spare && <small className="spare">{spareNote(item.spare.about)}</small>}
          </span>
          <span className="item-amount">{item.amount}</span>
        </span>
        <span className="tick">
          <Icon name={checking ? "home" : "check"} size={20} />
        </span>
      </button>
      {item.own && inBasket(item) && (
        <button className="item-remove" aria-label={t.shopping.remove(item.name)} onClick={() => removeItem(week, item.own!)}>
          <Icon name="close" size={18} />
        </button>
      )}
    </li>
  );

  return (
    <main className="shopping" data-checking={checking || undefined}>
      <header className="page-head">
        <h1>{checking ? t.shopping.checkTitle : t.shopping.title}</h1>
        <div className="shop-week">
          <div className="segments" role="group" aria-label={t.shopping.week}>
            {[0, 7].map((ahead) => (
              <button key={ahead} aria-pressed={week === addDays(thisWeek, ahead)} onClick={() => setWeek(addDays(thisWeek, ahead))}>
                {ahead ? t.week.nextWeek : t.week.thisWeek}
              </button>
            ))}
          </div>
          <span className="quiet">{formatWeekRange(week, addDays(week, 6))}</span>
        </div>
        {needed && (
          <div className="shop-tools">
            <button className="btn soft" aria-pressed={checking} onClick={() => setChecking(!checking)}>
              <Icon name={checking ? "basket" : "home"} size={20} /> {checking ? t.shopping.backToList : t.shopping.check}
            </button>
            {!checking && (
              <button className="btn soft" onClick={() => setSending(true)}>
                <Icon name="share" size={20} /> {t.shopping.share}
              </button>
            )}
          </div>
        )}
      </header>

      {!rows && offline && <p className="none">{t.shopping.noCopy}</p>}
      {trouble === "failed" && (
        <p className="notice" role="alert">
          {rows ? t.shopping.oldCopy : t.shopping.failed} {!waiting && <button onClick={() => setTries(tries + 1)}>{t.common.tryAgain}</button>}
        </p>
      )}
      {!rows && !trouble && (
        <p className="none loading" role="status">
          {t.shopping.loading}
        </p>
      )}
      {rows && offline && (
        <p className="notice" role="status">
          <Icon name="offline" size={20} /> {t.shopping.offline}
        </p>
      )}
      {checking && <p className="lead">{t.shopping.checkLead}</p>}

      {!checking && needed && inStore.length > 0 && (
        <div className="shop-progress">
          <progress max={inStore.length} value={inStore.length - left.length} aria-label={t.shopping.inBasket} />
          <p>
            <strong>{left.length === 0 ? t.shopping.allDone : t.shopping.left(left.length)}</strong>
            <span className="quiet">
              {t.shopping.progress(inStore.length - left.length, inStore.length)}
            </span>
          </p>
        </div>
      )}

      {rows && !needed && (
        <section className="empty">
          <Loose foods={["tomat", "citron", "morot", "basilika", "vitlök", "ägg"]} places={6} />
          <h2>{t.shopping.empty}</h2>
          <p>{t.shopping.emptyLead}</p>
          <Link className="btn" to="/">
            {t.shopping.plan}
          </Link>
        </section>
      )}

      <Steady key={`${week} ${checking}`} rows=".items li" />
      <div className="aisles">
        {AISLES.map((aisle) => {
          const here = listed.filter((item) => item.aisle === aisle);
          if (here.length === 0) return null;
          return (
            <section key={aisle} data-aisle={aisle}>
              <h2>{t.shopping.aisles[aisle]}</h2>
              <ul className="items">{here.map((item) => (checking ? row(item, home(item), () => void toggleHome(item.name)) : row(item, ticked(item), () => press(item))))}</ul>
            </section>
          );
        })}
      </div>

      {!checking && basket.length > 0 && (
        <section className="basket">
          <h2>{t.shopping.inBasket}</h2>
          <ul className="items">{basket.map((item) => row(item, ticked(item), () => press(item)))}</ul>
        </section>
      )}
      {!checking && atHome.length > 0 && (
        <p className="at-home quiet">
          <Icon name="home" size={18} /> {t.shopping.atHome(atHome.map((item) => item.name).join(", "))}
        </p>
      )}

      {!checking && (
        <form
          className="add-item"
          onSubmit={(event) => {
            event.preventDefault();
            addItem(week, line);
            setLine("");
          }}
        >
          <input aria-label={t.shopping.addLabel} placeholder={t.shopping.addHint} enterKeyHint="done" maxLength={120} value={line} onChange={(event) => setLine(event.target.value)} />
          <button className="round filled" aria-label={t.shopping.add}>
            <Icon name="plus" size={20} />
          </button>
        </form>
      )}

      {sending && <ShareSheet week={week} rows={left} already={alreadyNote} onClose={() => setSending(false)} />}
    </main>
  );
}

function ShareSheet({ week, rows, already, onClose }: { week: string; rows: ShopRow[]; already: (row: ShopRow) => string; onClose: () => void }) {
  const t = useTexts();
  /** Set when there is no clipboard to put it on, so the text is offered to copy by hand instead. */
  const [byHand, setByHand] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const text = AISLES.flatMap((aisle) => {
    const here = rows.filter((row) => row.aisle === aisle);
    return here.length ? [t.shopping.aisles[aisle], ...here.map((row) => {
          const about = [row.amount, already(row)].filter(Boolean).join(", ");
          return `- ${row.name}${about && ` (${about})`}`;
        }), ""] : [];
  })
    .join("\n")
    .trim();
  // Copying by hand: the text is put in a box and marked, ready for a long press or Ctrl+C.
  useEffect(() => {
    if (byHand) box.current?.select();
  }, [byHand]);
  const copy = async () => {
    if (await copyText(text)) {
      onClose();
      toast(texts().shopping.copied);
    } else setByHand(true);
  };
  return (
    <Sheet label={t.shopping.shareTitle} onClose={onClose}>
      <header className="sheet-head">
        <h2>{t.shopping.shareTitle}</h2>
      </header>
      <ul className="actions">
        {"share" in navigator && (
          <li>
            <button onClick={() => void navigator.share({ text }).then(onClose, () => {})}>
              <Icon name="share" /> {t.shopping.send}
            </button>
          </li>
        )}
        <li>
          <button onClick={() => void copy()}>
            <Icon name="copy" /> {t.shopping.copy}
          </button>
        </li>
        <li>
          <a href={api.exportUrl(week, "txt")} download>
            <Icon name="download" /> {t.shopping.asText}
          </a>
        </li>
        <li>
          <a href={api.exportUrl(week, "csv")} download>
            <Icon name="download" /> {t.shopping.asTable}
          </a>
        </li>
      </ul>
      {byHand && (
        <div className="by-hand">
          <p className="quiet small" role="status">
            {t.shopping.copyByHand}
          </p>
          <textarea ref={box} className="copy-text" readOnly rows={8} aria-label={t.shopping.copy} value={text} onFocus={(event) => event.target.select()} />
        </div>
      )}
    </Sheet>
  );
}
