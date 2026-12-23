import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { ShoppingListItem } from "../types";

interface Props {
  weekStart: string;
}

function formatQty(item: ShoppingListItem): string {
  if (item.quantity == null) return "";
  const q = Number.isInteger(item.quantity) ? String(item.quantity) : item.quantity.toFixed(2);
  return item.unit ? `${q} ${item.unit}` : q;
}

/** Copies text, falling back to the old textarea + execCommand path when the
 *  Clipboard API is missing. Browsers only expose it on a secure origin, and
 *  the household reads this over plain http on the LAN, where it is undefined
 *  and would fail every time. */
async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to the textarea fallback
    }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-1000px";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

export function ShoppingList({ weekStart }: Props) {
  const [items, setItems] = useState<ShoppingListItem[]>([]);
  const [pantryNames, setPantryNames] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [alreadyOpen, setAlreadyOpen] = useState(false);
  const [toggleError, setToggleError] = useState<{ name: string; message: string } | null>(null);
  const [toggling, setToggling] = useState<Set<string>>(new Set());

  useEffect(() => {
    setLoading(true);
    setAlreadyOpen(false);
    Promise.all([
      api.getShoppingList(weekStart).then((res) => setItems(res.items)),
      api.getPantry().then((res) => setPantryNames(new Set(res.names))),
    ])
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [weekStart]);

  const { need, have } = useMemo(() => {
    const need: ShoppingListItem[] = [];
    const have: ShoppingListItem[] = [];
    for (const item of items) {
      if (pantryNames.has(item.name)) {
        have.push(item);
      } else {
        need.push(item);
      }
    }
    return { need, have };
  }, [items, pantryNames]);

  function groupItems(list: ShoppingListItem[]) {
    const map = new Map<string, ShoppingListItem[]>();
    for (const item of list) {
      const entry = map.get(item.category) ?? [];
      entry.push(item);
      map.set(item.category, entry);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }

  const needGrouped = useMemo(() => groupItems(need), [need]);
  const haveGrouped = useMemo(() => groupItems(have), [have]);

  async function togglePantry(name: string) {
    setToggling((prev) => new Set(prev).add(name));
    setToggleError(null);
    try {
      const res = await api.setPantry(name);
      setPantryNames((prev) => {
        const next = new Set(prev);
        if (res.have) next.add(name);
        else next.delete(name);
        return next;
      });
    } catch (e) {
      // The toggle snaps back; the reason shows on the item.
      setToggleError({ name, message: (e as Error).message });
    } finally {
      setToggling((prev) => {
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
    }
  }

  const toggleFailed = (name: string) =>
    toggleError?.name === name && (
      <p className="error" role="alert">
        {toggleError.message}
      </p>
    );

  async function clearAll() {
    setToggling((prev) => new Set([...prev, ...pantryNames]));
    try {
      await api.clearPantry();
      setPantryNames(new Set());
      setAlreadyOpen(false);
    } catch {
      // silently ignore
    } finally {
      setToggling(new Set());
    }
  }

  async function copyToClipboard() {
    const text = needGrouped
      .map(
        ([category, categoryItems]) =>
          `${category}\n${categoryItems
            .map((i) => `- ${i.name}${formatQty(i) ? ` (${formatQty(i)})` : ""}`)
            .join("\n")}`,
      )
      .join("\n\n");
    const ok = await copyText(text);
    setCopyStatus(ok ? "Copied!" : "Could not copy — select and copy manually.");
    setTimeout(() => setCopyStatus(null), 2000);
  }

  if (loading) return <p>Loading shopping list…</p>;
  if (error) return <p className="error">{error}</p>;
  if (items.length === 0) {
    return <p>No recipes planned for this week yet — assign recipes in the plan above to build a shopping list.</p>;
  }

  return (
    <div>
      <div className="shopping-list-actions">
        <button onClick={copyToClipboard}>Copy list</button>
        <a className="button-link" href={api.exportUrl(weekStart, "txt")} download>
          Download .txt
        </a>
        <a className="button-link" href={api.exportUrl(weekStart, "csv")} download>
          Download .csv
        </a>
        {copyStatus && <span className="copy-status">{copyStatus}</span>}
      </div>
      <p className="hint">
        No official ICA integration exists (see README) — use these to paste into notes or search item-by-item in
        the ICA app.
      </p>

      {need.length === 0 ? (
        <p>Everything on this week's list is already at home. Nothing to buy!</p>
      ) : (
        needGrouped.map(([category, categoryItems]) => (
          <div className="shopping-category" key={category}>
            <h3>{category}</h3>
            <ul>
              {categoryItems.map((item) => (
                <li key={`${category}|${item.name}|${item.unit ?? ""}`}>
                  <div className="shopping-row">
                    <button
                      className="pantry-toggle"
                      aria-pressed={toggling.has(item.name) ? "mixed" : false}
                      disabled={toggling.has(item.name)}
                      onClick={() => togglePantry(item.name)}
                    >
                      <span className="pantry-toggle-icon" aria-hidden="true">
                        {toggling.has(item.name) ? "…" : "✓"}
                      </span>
                      <span className="pantry-toggle-label">Have it</span>
                    </button>
                    <span className="shopping-name">{item.name}</span>
                    {formatQty(item) && <span className="qty">{formatQty(item)}</span>}
                  </div>
                  {toggleFailed(item.name)}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      {have.length > 0 && (
        <div className="already-have">
          <button
            className="already-have-toggle"
            aria-expanded={alreadyOpen}
            onClick={() => setAlreadyOpen((o) => !o)}
          >
            Already have ({have.length} item{have.length !== 1 ? "s" : ""})
          </button>
          {alreadyOpen && (
            <div className="already-have-body">
              <button className="clear-pantry" onClick={clearAll}>
                Clear all
              </button>
              {haveGrouped.map(([category, categoryItems]) => (
                <div className="shopping-category already" key={category}>
                  <h3>{category}</h3>
                  <ul>
                    {categoryItems.map((item) => (
                      <li key={`have|${category}|${item.name}|${item.unit ?? ""}`}>
                        <div className="shopping-row">
                          <button
                            className="pantry-toggle"
                            aria-pressed={toggling.has(item.name) ? "mixed" : true}
                            disabled={toggling.has(item.name)}
                            onClick={() => togglePantry(item.name)}
                          >
                            <span className="pantry-toggle-icon" aria-hidden="true">
                              {toggling.has(item.name) ? "…" : "✓"}
                            </span>
                            <span className="pantry-toggle-label">Have it</span>
                          </button>
                          <span className="shopping-name">{item.name}</span>
                          {formatQty(item) && <span className="qty">{formatQty(item)}</span>}
                        </div>
                        {toggleFailed(item.name)}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
