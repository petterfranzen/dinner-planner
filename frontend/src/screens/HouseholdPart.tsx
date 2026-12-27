import { useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { dayAndMonth } from "../dateUtils";
import { texts, useLang, useTexts } from "../i18n";
import { doesNotFit, leave, othersIn, providerName, type useHousehold } from "../kitchen/household";
import { linkFor } from "../lib/invitation";

import { Icon } from "../ui/bits";
import { toast } from "../ui/toast";

/** The day here, not the one in Greenwich. */
const dateOf = (iso: string) => {
  const at = new Date(iso);
  return dayAndMonth(new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 10));
};

/** Who you plan with, in the settings: invite someone, take a link back, or leave. */
export function HouseholdPart({ household, load, onLeft }: { household: NonNullable<ReturnType<typeof useHousehold>["household"]>; load: () => void; onLeft: () => void }) {
  const t = useTexts();
  const lang = useLang();
  const [link, setLink] = useState<{ id: number; url: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** Shared recipes that don't fit in the person's own household. */
  const [tooMany, setTooMany] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // It was said in the language of before.
  useEffect(() => setError(null), [lang]);
  const others = othersIn(household);

  async function run(what: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (e) {
      if (doesNotFit(e) > 0) setTooMany(doesNotFit(e));
      else setError(e instanceof ApiError ? e.message : texts().join.offline);
      if (e instanceof ApiError) load();
    }
    setBusy(false);
  }

  const invite = () =>
    run(async () => {
      const { id, token } = await api.invite();
      setLink({ id, url: linkFor(token) });
      load();
    });
  const takeBack = (id: number) =>
    run(async () => {
      await api.takeBack(id);
      if (link?.id === id) setLink(null);
      load();
      toast(texts().household.takenBack);
    });
  const go = () =>
    run(async () => {
      const { recipesCopied, lost } = await leave(tooMany > 0);
      onLeft();
      const { alone, cameAlong } = texts().household;
      toast(`${alone}${recipesCopied > 0 ? cameAlong(recipesCopied) : ""}${lost}`);
    });
  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(
      () => toast(texts().household.copied),
      () => toast(texts().household.copyFailed),
    );

  return (
    <section className="household" aria-labelledby="household">
      <h3 id="household">{t.household.title}</h3>
      {others.length > 0 && (
        <ul className="members">
          {household.members.map((m, i) => (
            <li key={i}>
              <Icon name="user" size={20} />
              <span>
                <bdi>{m.name}</bdi>
                {m.you && ` ${t.household.you}`} <small>{providerName(m.provider)}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {link ? (
        <div className="invitation">
          <label htmlFor="invitation-link">{t.household.sendLink}</label>
          <input id="invitation-link" readOnly value={link.url} onFocus={(event) => event.target.select()} />
          <p className="quiet small">{t.household.linkRules}</p>
          <div className="sheet-row">
            {"share" in navigator && (
              <button className="btn" onClick={() => void navigator.share({ text: t.household.shareText, url: link.url }).catch(() => {})}>
                <Icon name="share" size={20} /> {t.household.share}
              </button>
            )}
            <button className={"share" in navigator ? "btn soft" : "btn"} onClick={() => void copy(link.url)}>
              <Icon name="copy" size={20} /> {t.household.copy}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="quiet small">{others.length > 0 ? t.household.sharing : t.household.planWith}</p>
          <button className="btn soft" disabled={busy} onClick={() => void invite()}>
            <Icon name="people" size={20} /> {t.household.invite}
          </button>
        </>
      )}
      {household.invites.length > 0 && (
        <ul className="invites" aria-label={t.household.open}>
          {household.invites.map((i) => (
            <li key={i.id}>
              <span>
                {link?.id === i.id ? t.household.thisLink : t.household.linkFrom(<bdi>{i.createdBy}</bdi>)} <small>{t.household.until(dateOf(i.expiresAt))}</small>
              </span>
              <button className="text-btn" disabled={busy} aria-label={link?.id === i.id ? t.household.takeBackThis : t.household.takeBackFrom(i.createdBy, dateOf(i.expiresAt))} onClick={() => void takeBack(i.id)}>
                {t.household.takeBack}
              </button>
            </li>
          ))}
        </ul>
      )}
      {household.canLeave &&
        (leaving ? (
          <div className="notice" role="alert">
            {tooMany > 0 ? (
              <p>{t.household.tooMany(tooMany)}</p>
            ) : (
              <p>{t.household.leaveSure(t.common.names(others))}</p>
            )}
            <div className="sheet-row">
              <button className="btn danger-btn" disabled={busy} onClick={() => void go()}>
                {tooMany > 0 ? t.household.leaveWithout : t.household.leaveNow}
              </button>
              <button
                className="btn soft"
                disabled={busy}
                onClick={() => {
                  setLeaving(false);
                  setTooMany(0);
                }}
              >
                {t.household.stay}
              </button>
            </div>
          </div>
        ) : (
          <button className="text-btn leave" onClick={() => setLeaving(true)}>
            {t.household.leave}
          </button>
        ))}
    </section>
  );
}
