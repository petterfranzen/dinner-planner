import { useState } from "react";
import { api, type AuthUser } from "../api/client";
import { useTexts } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { unsaved } from "../kitchen/draft";
import { dropInvitation } from "../lib/invitation";
import { sendLast } from "../kitchen/ticks";
import { clearScope } from "../lib/store";
import { applyTheme, currentTheme, type Theme } from "../ui/theme";
import { othersIn, useHousehold } from "../kitchen/household";
import { Icon, Sheet } from "../ui/bits";
import { HouseholdPart } from "./HouseholdPart";

const THEMES: Theme[] = ["auto", "light", "dark"];

interface Props {
  user: AuthUser | null;
  onClose: () => void;
  onSignedOut: () => void;
  onLeft: () => void;
}

export function AccountSheet({ user, onClose, onSignedOut, onLeft }: Props) {
  const t = useTexts();
  const { household, failed, load } = useHousehold(user !== null);
  const others = household ? othersIn(household) : [];
  const [theme, setTheme] = useState(currentTheme());
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<"signOutFailed" | "deleteFailed" | null>(null);

  const leave = (request: Promise<unknown>, failure: "signOutFailed" | "deleteFailed") =>
    request.then(
      () => {
        clearScope();
        // Whoever signs in next in this tab was not the one invited.
        dropInvitation();
        onSignedOut();
      },
      () => setError(failure),
    );

  return (
    <Sheet label={t.account.settings} onClose={onClose}>
      <header className="sheet-head">
        <h2>{user ? user.displayName : t.account.settings}</h2>
        <p className="quiet">
          {user
            ? others.length > 0
              ? t.account.together(t.common.names(others))
              : household
                ? t.account.alone
                : failed
                  ? t.account.householdFailed
                  : "\u00a0"
            : t.account.noSignIn}
        </p>
      </header>
      {error && (
        <p className="error" role="alert">
          {t.account[error]}
        </p>
      )}
      {household && <HouseholdPart household={household} load={load} onLeft={onLeft} />}
      <fieldset className="theme">
        <legend>{t.language.label}</legend>
        <LanguageSwitch />
      </fieldset>
      <fieldset className="theme">
        <legend>{t.account.appearance}</legend>
        <div className="segments">
          {THEMES.map((id) => (
            <button
              key={id}
              aria-pressed={theme === id}
              onClick={() => {
                applyTheme(id);
                setTheme(id);
              }}
            >
              {t.account.themes[id]}
            </button>
          ))}
        </div>
      </fieldset>
      <ul className="actions">
        <li>
          <a href="/privacy">
            <Icon name="note" /> {t.account.privacy}
          </a>
        </li>
        <li>
          <a href="/photos">
            <Icon name="camera" /> {t.photos.title}
          </a>
        </li>
        {user && (
          <li>
            <button onClick={() => leave(sendLast().then(api.logout), "signOutFailed")}>
              <Icon name="arrow" />
              <span>
                {t.account.signOut}
                {unsaved() && <small>{t.account.unsaved}</small>}
              </span>
            </button>
          </li>
        )}
        {user && !asking && (
          <li>
            <button className="danger" onClick={() => setAsking(true)}>
              <Icon name="trash" /> {t.account.delete}
            </button>
          </li>
        )}
      </ul>
      {asking && (
        <div className="notice" role="alert">
          <p>
            <strong>{t.account.deleteSure}</strong>{" "}
            {others.length > 0
              ? t.account.deleteShared(t.common.names(others))
              : t.account.deleteAlone}
          </p>
          <div className="sheet-row">
            <button className="btn danger-btn" onClick={() => leave(api.deleteAccount(), "deleteFailed")}>
              {others.length > 0 ? t.account.delete : t.account.deleteAll}
            </button>
            <button className="btn soft" onClick={() => setAsking(false)}>
              {t.account.keep}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
