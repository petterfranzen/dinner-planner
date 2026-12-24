import { useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { addDays, currentWeekStart, formatWeekRange } from "../dateUtils";
import { addItem, loadShopping, removeItem, setTick, toggleHome, useShopping, type ShopRow } from "../kitchen/shopping";
import { loadTicks } from "../kitchen/ticks";
import { AISLE_NAME, AISLES } from "../lib/aisles";
import { useFoodUses } from "../kitchen/uses";
import { cap, count, langOf } from "../lib/text";
import { Loose } from "../plate/Loose";
import { Icon, Link, Sheet } from "../ui/bits";
import { toast } from "../ui/toast";
import { useWeekOnShow } from "../ui/useWeekNow";

/** Long words in boxes of their own: the amount goes below before one is broken, and a hyphen comes only when the word is wider than the row. */
const wholeWords = (text: string) => text.split(/(\S{8,})/).map((part, i) => (i % 2 ? <span key={i} className="whole">{part}</span> : part));

export function ShoppingScreen() {
  const { thisWeek, week, setWeek } = useWeekOnShow(() => {
    const asked = new URLSearchParams(location.search).get("week");
    return asked && /^\d{4}-\d\d-\d\d$/.test(asked) ? asked : currentWeekStart();
  });
  const [checking, setChecking] = useState(false);
  const [trouble, setTrouble] = useState<"offline" | "failed" | null>(null);
  const offline = trouble === "offline";
  const [tries, setTries] = useState(0);
  const [sending, setSending] = useState(false);
  const [line, setLine] = useState("");
  const { rows, ticked, partly, home } = useShopping(week);
  const uses = useFoodUses(week);

  useEffect(() => {
    const load = () =>
      loadShopping(week).then(
        () => setTrouble(null),
        (error) => setTrouble(error instanceof ApiError ? "failed" : "offline"),
      );
    void load();
    // Someone else in the household may be in the same shop.
    const others = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) void loadTicks(week).catch(() => {});
    }, 20_000);
    const lost = () => setTrouble("offline");
    const look = () => document.visibilityState === "visible" && void load();
    window.addEventListener("online", load);
    window.addEventListener("offline", lost);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(others);
      window.removeEventListener("online", load);
      window.removeEventListener("offline", lost);
      document.removeEventListener("visibilitychange", look);
    };
  }, [week, tries]);

  const all = rows ?? [];
  const inStore = all.filter((row) => !home(row));
  const left = inStore.filter((row) => !ticked(row));
  const basket = inStore.filter(ticked);
  const atHome = all.filter(home);
  const listed = checking ? all.filter((row) => !row.own) : left;

  // One word alone rarely tells: "palsternackor" has no å, ä or ö.
  const lang = langOf(all.map((item) => item.name).join(" "));

  const row = (item: ShopRow, on: boolean, press: () => void) => (
    <li key={item.key} data-on={on || undefined}>
      <button role="checkbox" aria-checked={on} onClick={press}>
        <span className="item-words">
          <span className="item-name">
            <span lang={lang}>{wholeWords(cap(item.name))}</span>
            {!on && uses(item.name) && <small lang={langOf(uses(item.name))}>{wholeWords(uses(item.name))}</small>}
            {!on && partly(item) && <small>{partly(item)} already in the basket</small>}
          </span>
          <span className="item-amount">{item.amount}</span>
        </span>
        <span className="tick">
          <Icon name={checking ? "home" : "check"} size={20} />
        </span>
      </button>
      {item.own && on && (
        <button className="item-remove" aria-label={`Remove ${item.name}`} onClick={() => removeItem(week, item.own!)}>
          <Icon name="close" size={18} />
        </button>
      )}
    </li>
  );

  return (
    <main className="shopping" data-checking={checking || undefined}>
      <header className="page-head">
        <h1>{checking ? "What’s at home?" : "Shopping"}</h1>
        <div className="shop-week">
          <div className="segments" role="group" aria-label="Week">
            {[0, 7].map((ahead) => (
              <button key={ahead} aria-pressed={week === addDays(thisWeek, ahead)} onClick={() => setWeek(addDays(thisWeek, ahead))}>
                {ahead ? "Next week" : "This week"}
              </button>
            ))}
          </div>
          <span className="quiet">{formatWeekRange(week, addDays(week, 6))}</span>
        </div>
        {rows && all.length > 0 && (
          <div className="shop-tools">
            <button className="btn soft" aria-pressed={checking} onClick={() => setChecking(!checking)}>
              <Icon name={checking ? "basket" : "home"} size={20} /> {checking ? "Back to the list" : "Check the kitchen"}
            </button>
            {!checking && (
              <button className="btn soft" onClick={() => setSending(true)}>
                <Icon name="share" size={20} /> Share
              </button>
            )}
          </div>
        )}
      </header>

      {!rows && offline && <p className="none">There&rsquo;s no copy of this week&rsquo;s list on this device yet. It is fetched when the connection is back.</p>}
      {trouble === "failed" && (
        <p className="notice" role="alert">
          {rows ? "The list couldn’t be updated. This is the last copy." : "The list couldn’t be loaded."} <button onClick={() => setTries(tries + 1)}>Try again</button>
        </p>
      )}
      {!rows && !trouble && (
        <p className="none loading" role="status">
          Loading the list…
        </p>
      )}
      {rows && offline && (
        <p className="notice" role="status">
          <Icon name="offline" size={20} /> No connection. The list still works, and what you tick is sent when the connection is back.
        </p>
      )}
      {checking && <p className="lead">Tap what you already have. It leaves the list, this week and the next, until you tap it again.</p>}

      {!checking && inStore.length > 0 && (
        <div className="shop-progress">
          <progress max={inStore.length} value={basket.length} aria-label="In the basket" />
          <p>
            <strong>{left.length === 0 ? "All done" : `${count(left.length, "thing")} left`}</strong>
            <span className="quiet">
              {basket.length} of {inStore.length} in the basket
            </span>
          </p>
        </div>
      )}

      {rows && all.length === 0 && (
        <section className="empty">
          <Loose foods={["tomat", "citron", "morot", "basilika", "vitlök", "ägg"]} places={6} />
          <h2>Nothing to buy yet</h2>
          <p>Plan a dinner and what it needs shows up here, added together and sorted by aisle.</p>
          <Link className="btn" to="/">
            Plan the week
          </Link>
        </section>
      )}

      <div className="aisles">
        {AISLES.map((aisle) => {
          const here = listed.filter((item) => item.aisle === aisle);
          if (here.length === 0) return null;
          return (
            <section key={aisle} data-aisle={aisle}>
              <h2>{AISLE_NAME[aisle]}</h2>
              <ul className="items">{here.map((item) => (checking ? row(item, home(item), () => void toggleHome(item.name)) : row(item, false, () => setTick(week, item, true))))}</ul>
            </section>
          );
        })}
      </div>

      {!checking && basket.length > 0 && (
        <section className="basket">
          <h2>In the basket</h2>
          <ul className="items">{basket.map((item) => row(item, true, () => setTick(week, item, false)))}</ul>
        </section>
      )}
      {!checking && atHome.length > 0 && (
        <p className="at-home quiet">
          <Icon name="home" size={18} /> At home already: {atHome.map((item) => item.name).join(", ")}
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
          <input aria-label="Add something else" placeholder="Add 2 l mjölk" enterKeyHint="done" maxLength={120} value={line} onChange={(event) => setLine(event.target.value)} />
          <button className="round filled" aria-label="Add to the list">
            <Icon name="plus" size={20} />
          </button>
        </form>
      )}

      {sending && <ShareSheet week={week} rows={left} partly={partly} onClose={() => setSending(false)} />}
    </main>
  );
}

function ShareSheet({ week, rows, partly, onClose }: { week: string; rows: ShopRow[]; partly: (row: ShopRow) => string; onClose: () => void }) {
  const text = AISLES.flatMap((aisle) => {
    const here = rows.filter((row) => row.aisle === aisle);
    return here.length ? [AISLE_NAME[aisle], ...here.map((row) => `- ${row.name}${row.amount ? ` (${row.amount}${partly(row) && `, ${partly(row)} already in the basket`})` : ""}`), ""] : [];
  })
    .join("\n")
    .trim();
  return (
    <Sheet label="Share the list" onClose={onClose}>
      <header className="sheet-head">
        <h2>Share the list</h2>
      </header>
      <ul className="actions">
        {"share" in navigator && (
          <li>
            <button onClick={() => void navigator.share({ text }).then(onClose, () => {})}>
              <Icon name="share" /> Send it as a message
            </button>
          </li>
        )}
        <li>
          <button
            onClick={() =>
              navigator.clipboard.writeText(text).then(
                () => {
                  onClose();
                  toast("Copied. Paste it anywhere.");
                },
                () => toast("Copying isn't allowed here."),
              )
            }
          >
            <Icon name="copy" /> Copy as text
          </button>
        </li>
        <li>
          <a href={api.exportUrl(week, "txt")} download>
            <Icon name="download" /> Download as a text file
          </a>
        </li>
        <li>
          <a href={api.exportUrl(week, "csv")} download>
            <Icon name="download" /> Download as a table (CSV)
          </a>
        </li>
      </ul>
    </Sheet>
  );
}
