import { useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { addDays, currentWeekStart, formatWeekRange } from "../dateUtils";
import { addItem, loadShopping, removeItem, toggleHome, toggleTick, useShopping } from "../kitchen/shopping";
import { AISLE_NAME, AISLES, type Row } from "../lib/aisles";
import { useFoodUses } from "../kitchen/uses";
import { cap, count } from "../lib/text";
import { Loose } from "../plate/Loose";
import { Icon, Link, Sheet } from "../ui/bits";
import { toast } from "../ui/toast";

/** The design for a shared kitchen is shown in the preview build only: the server can't do it yet. */
const PREVIEW = import.meta.env.VITE_PREVIEW === "1";

export function ShoppingScreen() {
  const thisWeek = currentWeekStart();
  const [week, setWeek] = useState(() => {
    const asked = new URLSearchParams(location.search).get("week");
    return asked && /^\d{4}-\d\d-\d\d$/.test(asked) ? asked : thisWeek;
  });
  const [checking, setChecking] = useState(false);
  const [offline, setOffline] = useState(false);
  const [sending, setSending] = useState(false);
  const [line, setLine] = useState("");
  const { rows, ticked, home } = useShopping(week);
  const uses = useFoodUses(week);

  useEffect(() => {
    const load = () =>
      loadShopping(week).then(
        () => setOffline(false),
        (error) => setOffline(!(error instanceof ApiError)),
      );
    void load();
    const lost = () => setOffline(true);
    const look = () => document.visibilityState === "visible" && void load();
    window.addEventListener("online", load);
    window.addEventListener("offline", lost);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("online", load);
      window.removeEventListener("offline", lost);
      document.removeEventListener("visibilitychange", look);
    };
  }, [week]);

  const all = rows ?? [];
  const inStore = all.filter((row) => !home(row));
  const left = inStore.filter((row) => !ticked.includes(row.key));
  const basket = inStore.filter((row) => ticked.includes(row.key));
  const atHome = all.filter(home);
  const listed = checking ? all.filter((row) => !row.key.startsWith("added ")) : left;

  const row = (item: Row, on: boolean, press: () => void) => (
    <li key={item.key} data-on={on || undefined}>
      <button role="checkbox" aria-checked={on} onClick={press}>
        <span className="item-name">
          {cap(item.name)}
          {!on && uses(item.name) && <small>{uses(item.name)}</small>}
        </span>
        <span className="item-amount">{item.amount}</span>
        <span className="tick">
          <Icon name={checking ? "home" : "check"} size={20} />
        </span>
      </button>
      {item.key.startsWith("added ") && on && (
        <button className="item-remove" aria-label={`Remove ${item.name}`} onClick={() => removeItem(week, item.key)}>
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

      {offline && (
        <p className="notice" role="status">
          <Icon name="offline" size={20} /> No connection. The list still works, and ticks are kept on this phone.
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
              <ul className="items">{here.map((item) => (checking ? row(item, home(item), () => void toggleHome(item.name)) : row(item, false, () => toggleTick(week, item.key))))}</ul>
            </section>
          );
        })}
      </div>

      {!checking && basket.length > 0 && (
        <section className="basket">
          <h2>In the basket</h2>
          <ul className="items">{basket.map((item) => row(item, true, () => toggleTick(week, item.key)))}</ul>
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
          <input aria-label="Add something else" placeholder="Something else? 2 l mjölk" enterKeyHint="done" maxLength={120} value={line} onChange={(event) => setLine(event.target.value)} />
          <button className="round filled" aria-label="Add to the list">
            <Icon name="plus" size={20} />
          </button>
        </form>
      )}

      {sending && <ShareSheet week={week} rows={left} onClose={() => setSending(false)} />}
    </main>
  );
}

function ShareSheet({ week, rows, onClose }: { week: string; rows: Row[]; onClose: () => void }) {
  const text = AISLES.flatMap((aisle) => {
    const here = rows.filter((row) => row.aisle === aisle);
    return here.length ? [AISLE_NAME[aisle], ...here.map((row) => `- ${row.name}${row.amount ? ` (${row.amount})` : ""}`), ""] : [];
  })
    .join("\n")
    .trim();
  return (
    <Sheet label="Share the list" onClose={onClose}>
      <header className="sheet-head">
        <h2>Share the list</h2>
      </header>
      {PREVIEW && (
        <section className="household" data-ground="mint">
          <h3>Shop together</h3>
          <p>Invite someone to your kitchen. You see the same week and the same list, and what one of you ticks disappears for both.</p>
          <button className="btn" onClick={() => toast("Preview only: the invitation comes with the server work.")}>
            <Icon name="people" size={20} /> Invite someone
          </button>
        </section>
      )}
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
