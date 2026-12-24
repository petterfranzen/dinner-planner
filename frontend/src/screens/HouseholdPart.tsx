import { useState } from "react";
import { api, ApiError } from "../api/client";
import { doesNotFit, leave, listNames, othersIn, providerName, type useHousehold } from "../kitchen/household";
import { linkFor } from "../lib/invitation";
import { count } from "../lib/text";
import { Icon } from "../ui/bits";
import { toast } from "../ui/toast";

const OFFLINE = "There’s no connection right now. Try again.";
const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** Who you plan with, in the settings: invite someone, take a link back, or leave. */
export function HouseholdPart({ household, load, onLeft }: { household: NonNullable<ReturnType<typeof useHousehold>["household"]>; load: () => void; onLeft: () => void }) {
  const [link, setLink] = useState<{ id: number; url: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** Shared recipes that don't fit in the person's own household. */
  const [tooMany, setTooMany] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = othersIn(household);

  async function run(what: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (e) {
      if (doesNotFit(e) > 0) setTooMany(doesNotFit(e));
      else setError(e instanceof ApiError ? e.message : OFFLINE);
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
      toast("That link no longer works.");
    });
  const go = () =>
    run(async () => {
      const { recipesCopied, lost } = await leave(tooMany > 0);
      onLeft();
      toast(`You plan on your own again.${recipesCopied > 0 ? ` ${count(recipesCopied, "recipe")} came along.` : ""}${lost}`);
    });
  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(
      () => toast("Copied. Paste it anywhere."),
      () => toast("Copying isn't allowed here."),
    );

  return (
    <section className="household" aria-labelledby="household">
      <h3 id="household">Household</h3>
      {others.length > 0 && (
        <ul className="members">
          {household.members.map((m, i) => (
            <li key={i}>
              <Icon name="user" size={20} />
              <span>
                <bdi>{m.name}</bdi>
                {m.you && " (you)"} <small>{providerName(m.provider)}</small>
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
          <label htmlFor="invitation-link">Send this link to one person</label>
          <input id="invitation-link" readOnly value={link.url} onFocus={(event) => event.target.select()} />
          <p className="quiet small">
            It works once, for 7 days. Whoever opens it and says yes sees and changes everything you do here, and only they can take themselves out again.
          </p>
          <div className="sheet-row">
            {"share" in navigator && (
              <button className="btn" onClick={() => void navigator.share({ text: "Plan dinners with me", url: link.url }).catch(() => {})}>
                <Icon name="share" size={20} /> Share
              </button>
            )}
            <button className={"share" in navigator ? "btn soft" : "btn"} onClick={() => void copy(link.url)}>
              <Icon name="copy" size={20} /> Copy
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="quiet small">
            {others.length > 0
              ? "You share recipes, the week, what is at home and the shopping list. What one of you ticks or adds to the list, everyone sees."
              : "Plan with someone: you then share recipes, the week, what is at home and the shopping list."}
          </p>
          <button className="btn soft" disabled={busy} onClick={() => void invite()}>
            <Icon name="people" size={20} /> Invite someone
          </button>
        </>
      )}
      {household.invites.length > 0 && (
        <ul className="invites" aria-label="Open invitations">
          {household.invites.map((i) => (
            <li key={i.id}>
              <span>
                {link?.id === i.id ? "This link" : <>Link from <bdi>{i.createdBy}</bdi></>} <small>works until {dateOf(i.expiresAt)}</small>
              </span>
              <button className="text-btn" disabled={busy} aria-label={`Take back ${link?.id === i.id ? "this link" : `the link from ${i.createdBy}, ${dateOf(i.expiresAt)}`}`} onClick={() => void takeBack(i.id)}>
                Take back
              </button>
            </li>
          ))}
        </ul>
      )}
      {household.canLeave &&
        (leaving ? (
          <div className="notice" role="alert">
            {tooMany > 0 ? (
              <p>
                <strong>Not everything fits.</strong> There is no room for {count(tooMany, "of the shared recipes", "of the shared recipes")} in your own household. You can leave
                without {tooMany === 1 ? "it" : "them"}, or stay and save what you want first.
              </p>
            ) : (
              <p>
                <strong>Leave the household?</strong> You get copies of the shared recipes. The week, the shopping list and what is at home stay with {listNames(others)}. If you
                came here by invitation, what you had before comes back. To return you need a new invitation.
              </p>
            )}
            <div className="sheet-row">
              <button className="btn danger-btn" disabled={busy} onClick={() => void go()}>
                {tooMany > 0 ? "Leave without them" : "Leave"}
              </button>
              <button
                className="btn soft"
                disabled={busy}
                onClick={() => {
                  setLeaving(false);
                  setTooMany(0);
                }}
              >
                Stay
              </button>
            </div>
          </div>
        ) : (
          <button className="text-btn leave" onClick={() => setLeaving(true)}>
            Leave the household
          </button>
        ))}
    </section>
  );
}
