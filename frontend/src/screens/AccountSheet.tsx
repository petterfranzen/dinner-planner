import { useState } from "react";
import { api, type AuthUser } from "../api/client";
import { unsaved } from "../kitchen/draft";
import { dropInvitation } from "../lib/invitation";
import { sendLast } from "../kitchen/ticks";
import { clearScope } from "../lib/store";
import { applyTheme, currentTheme, type Theme } from "../ui/theme";
import { listNames, othersIn, useHousehold } from "../kitchen/household";
import { Icon, Sheet } from "../ui/bits";
import { HouseholdPart } from "./HouseholdPart";

const THEMES: [Theme, string][] = [
  ["auto", "Like the device"],
  ["light", "Light"],
  ["dark", "Dark"],
];

interface Props {
  user: AuthUser | null;
  onClose: () => void;
  onSignedOut: () => void;
  onLeft: () => void;
}

export function AccountSheet({ user, onClose, onSignedOut, onLeft }: Props) {
  const { household, failed, load } = useHousehold(user !== null);
  const others = household ? othersIn(household) : [];
  const [theme, setTheme] = useState(currentTheme());
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leave = (request: Promise<unknown>, message: string) =>
    request.then(
      () => {
        clearScope();
        // Whoever signs in next in this tab was not the one invited.
        dropInvitation();
        onSignedOut();
      },
      () => setError(message),
    );

  return (
    <Sheet label="Settings" onClose={onClose}>
      <header className="sheet-head">
        <h2>{user ? user.displayName : "Settings"}</h2>
        <p className="quiet">
          {user
            ? others.length > 0
              ? `You plan together with ${listNames(others)}.`
              : household
                ? "Your recipes, weeks and pantry belong to your account alone."
                : failed
                  ? "Your household can’t be shown right now."
                  : "\u00a0"
            : "No sign-in here: everyone who can reach this page shares the same recipes and week."}
        </p>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {household && <HouseholdPart household={household} load={load} onLeft={onLeft} />}
      <fieldset className="theme">
        <legend>Appearance</legend>
        <div className="segments">
          {THEMES.map(([id, label]) => (
            <button
              key={id}
              aria-pressed={theme === id}
              onClick={() => {
                applyTheme(id);
                setTheme(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <ul className="actions">
        <li>
          <a href="/privacy">
            <Icon name="note" /> How your data is handled
          </a>
        </li>
        {user && (
          <li>
            <button onClick={() => leave(sendLast().then(api.logout), "Sign out failed, please try again.")}>
              <Icon name="arrow" />
              <span>
                Sign out
                {unsaved() && <small>Your unsaved recipe is thrown away</small>}
              </span>
            </button>
          </li>
        )}
        {user && !asking && (
          <li>
            <button className="danger" onClick={() => setAsking(true)}>
              <Icon name="trash" /> Delete my account
            </button>
          </li>
        )}
      </ul>
      {asking && (
        <div className="notice" role="alert">
          <p>
            <strong>Delete your account?</strong>{" "}
            {others.length > 0
              ? `You leave the household. The recipes, weeks and pantry you share stay with ${listNames(others)}. If you had something of your own before you joined, it is removed. This cannot be undone.`
              : "This removes your recipes, meal plans and pantry marks, and cannot be undone."}
          </p>
          <div className="sheet-row">
            <button className="btn danger-btn" onClick={() => leave(api.deleteAccount(), "Could not delete the account. Please try again.")}>
              {others.length > 0 ? "Delete my account" : "Delete everything"}
            </button>
            <button className="btn soft" onClick={() => setAsking(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
