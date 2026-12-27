import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { texts, useLang, useTexts } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { doesNotFit, join, othersIn, providerName } from "../kitchen/household";
import { dropInvitation, useInvitation } from "../lib/invitation";
import { go } from "../lib/router";

import { Loose } from "../plate/Loose";
import { Loading, Unreachable } from "../ui/bits";
import { toast } from "../ui/toast";
import { Wordmark } from "../ui/Wordmark";
import type { Household, Invitation } from "../types";

const AROUND = ["tomat", "dill", "citron", "blåbär", "rödlök", "basilika"];

type Found = { invitation: Invitation; household: Household; own: number };

/** Where an invitation link leads. Nothing is joined before the person has seen who is there and says yes. */
export function JoinScreen({ onJoined }: { onJoined: () => void }) {
  const t = useTexts();
  const token = useInvitation();
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState<string | "unreachable" | null>(null);

  const look = useCallback(() => {
    setFound(null);
    setFailed(null);
    if (!token) return;
    Promise.all([api.lookUp(token), api.household(), api.listRecipes()]).then(
      ([invitation, household, recipes]) => setFound({ invitation, household, own: recipes.length }),
      (error) => setFailed(error instanceof ApiError && error.status < 500 ? error.message : "unreachable"),
    );
  }, [token]);
  useEffect(look, [look]);

  if (failed === "unreachable") return <Unreachable title={t.join.failed} retry={look} choose />;
  if (token && !found && !failed) return <Loading />;
  return (
    <main className="join">
      <Loose foods={AROUND} places={6} />
      <section>
        <Wordmark />
        {found ? (
          <Asked key={token} {...found} token={token!} onJoined={onJoined} />
        ) : (
          <>
            <h1>{t.join.none}</h1>
            <p className="lead">{failed ?? t.join.openAgain}</p>
            <ToWeek />
          </>
        )}
        {/* The server's answer is in the language it was asked in. */}
        <LanguageSwitch onChoose={() => failed && look()} />
      </section>
    </main>
  );
}

function ToWeek() {
  return (
    <button
      className="btn"
      onClick={() => {
        dropInvitation();
        go("/", true);
      }}
    >
      {useTexts().join.toWeek}
    </button>
  );
}

function Asked({ invitation, household, own, token, onJoined }: Found & { token: string; onJoined: () => void }) {
  const t = useTexts();
  const lang = useLang();
  const { invitedBy, members, recipeCount } = invitation;
  const [bring, setBring] = useState(own > 0);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // It was said in the language of before.
  useEffect(() => setError(null), [lang]);
  const who = <bdi>{invitedBy.name}</bdi>;

  if (invitation.alreadyMember) {
    return (
      <>
        <h1>{t.join.already}</h1>
        <p className="lead">{t.join.alreadyLead}</p>
        <ToWeek />
      </>
    );
  }
  const sharing = othersIn(household);
  if (sharing.length > 0) {
    return (
      <>
        <h1>{t.join.one}</h1>
        <p className="lead">{t.join.oneLead(who, providerName(invitedBy.provider), t.common.names(sharing))}</p>
        <ToWeek />
      </>
    );
  }

  async function say(yes: () => ReturnType<typeof join>) {
    setJoining(true);
    setError(null);
    try {
      const { lost } = await yes();
      dropInvitation();
      onJoined();
      const now = texts();
      toast(now.join.together(now.common.names(members)) + lost);
    } catch (e) {
      const left = doesNotFit(e);
      if (left > 0) setBring(false);
      setError(
        left > 0
          ? texts().join.noRoom(left)
          : e instanceof ApiError
            ? e.message
            : texts().join.offline,
      );
      setJoining(false);
    }
  }

  return (
    <>
      <h1>
        {t.join.title(<span className="who">{who}?</span>)}
      </h1>
      <p className="lead">{t.join.lead(who, providerName(invitedBy.provider))}</p>
      <dl className="join-facts">
        <div>
          <dt>{t.join.inHousehold}</dt>
          <dd>{t.common.names(members)}</dd>
        </div>
        <div>
          <dt>{t.join.share}</dt>
          <dd>{t.join.shareWhat(recipeCount)}</dd>
        </div>
        <div>
          <dt>{t.join.see}</dt>
          <dd>{t.join.seeWhat}</dd>
        </div>
        <div>
          <dt>{t.join.now}</dt>
          <dd>{t.join.nowWhat}</dd>
        </div>
      </dl>
      {own > 0 && (
        <label className="check">
          <input type="checkbox" checked={bring} onChange={(event) => setBring(event.target.checked)} />
          <span>{t.join.bring(own)}</span>
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="join-buttons">
        <button className="btn" disabled={joining} onClick={() => void say(() => join(token, bring))}>
          {joining ? t.join.joining : t.join.yes}
        </button>
        <button
          className="btn soft"
          disabled={joining}
          onClick={() => {
            dropInvitation();
            go("/", true);
          }}
        >
          {t.join.no}
        </button>
      </div>
    </>
  );
}
