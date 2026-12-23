import { useState } from "react";
import { api, type AuthUser } from "../api/client";
import { unsaved } from "../kitchen/draft";
import { clearPhotos } from "../lib/photos";
import { clearScope } from "../lib/store";
import { applyTheme, currentTheme, type Theme } from "../ui/theme";
import { Icon, Sheet } from "../ui/bits";

const THEMES: [Theme, string][] = [
  ["auto", "Like the phone"],
  ["light", "Light"],
  ["dark", "Dark"],
];

export function AccountSheet({ user, onClose, onSignedOut }: { user: AuthUser | null; onClose: () => void; onSignedOut: () => void }) {
  const [theme, setTheme] = useState(currentTheme());
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leave = (request: Promise<unknown>, message: string) =>
    request.then(
      async () => {
        clearScope();
        await clearPhotos().catch(() => {});
        onSignedOut();
      },
      () => setError(message),
    );

  return (
    <Sheet label="Settings" onClose={onClose}>
      <header className="sheet-head">
        <h2>{user ? user.displayName : "Settings"}</h2>
        <p className="quiet">
          {user ? "Your recipes, weeks and pantry belong to your account alone." : "No sign-in here: everyone who can reach this page shares the same recipes and week."}
        </p>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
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
            <button onClick={() => leave(api.logout(), "Sign out failed, please try again.")}>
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
            <strong>Delete your account?</strong> This removes your recipes, meal plans and pantry marks, and cannot be undone.
          </p>
          <div className="sheet-row">
            <button className="btn danger-btn" onClick={() => leave(api.deleteAccount(), "Could not delete the account. Please try again.")}>
              Delete everything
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
