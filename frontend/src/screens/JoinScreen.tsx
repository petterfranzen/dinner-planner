import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { doesNotFit, join, listNames, othersIn, providerName } from "../kitchen/household";
import { dropInvitation, useInvitation } from "../lib/invitation";
import { go } from "../lib/router";
import { count } from "../lib/text";
import { Loose } from "../plate/Loose";
import { Loading, Unreachable } from "../ui/bits";
import { toast } from "../ui/toast";
import { Wordmark } from "../ui/Wordmark";
import type { Household, Invitation } from "../types";

const AROUND = ["tomat", "dill", "citron", "blåbär", "rödlök", "basilika"];

type Found = { invitation: Invitation; household: Household; own: number };

/** Where an invitation link leads. Nothing is joined before the person has seen who is there and says yes. */
export function JoinScreen({ onJoined }: { onJoined: () => void }) {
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

  if (failed === "unreachable") return <Unreachable title="The invitation can’t be opened" retry={look} />;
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
            <h1>No invitation here</h1>
            <p className="lead">{failed ?? "Open the link you were sent once more."}</p>
            <ToWeek />
          </>
        )}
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
      To my week
    </button>
  );
}

function Asked({ invitation, household, own, token, onJoined }: Found & { token: string; onJoined: () => void }) {
  const { invitedBy, members, recipeCount } = invitation;
  const [bring, setBring] = useState(own > 0);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (invitation.alreadyMember) {
    return (
      <>
        <h1>You&rsquo;re already in</h1>
        <p className="lead">This invitation is to the household you are in. Send the link to someone else, or take it back in the settings.</p>
        <ToWeek />
      </>
    );
  }
  const sharing = othersIn(household);
  if (sharing.length > 0) {
    return (
      <>
        <h1>One household at a time</h1>
        <p className="lead">
          <bdi>{invitedBy.name}</bdi> ({providerName(invitedBy.provider)}) invites you, but you already share one with {listNames(sharing)}. Leave it in the settings first, then
          open the link again.
        </p>
        <ToWeek />
      </>
    );
  }

  async function say(yes: () => ReturnType<typeof join>) {
    setJoining(true);
    setError(null);
    try {
      await yes();
      dropInvitation();
      onJoined();
      toast(`You now plan together with ${listNames(members)}.`);
    } catch (e) {
      const left = doesNotFit(e);
      if (left > 0) setBring(false);
      setError(
        left > 0
          ? `There isn’t room for ${left === 1 ? "one of your recipes" : `${left} of your recipes`} there. You can join without them; they stay stored for you.`
          : e instanceof ApiError
            ? e.message
            : "There’s no connection right now. Try again.",
      );
      setJoining(false);
    }
  }

  return (
    <>
      <h1>
        Plan dinners with <span className="who"><bdi>{invitedBy.name}</bdi>?</span>
      </h1>
      <p className="lead">
        <bdi>{invitedBy.name}</bdi> signs in with {providerName(invitedBy.provider)}. Only say yes if you know who it is.
      </p>
      <dl className="join-facts">
        <div>
          <dt>In the household</dt>
          <dd>{listNames(members)}</dd>
        </div>
        <div>
          <dt>You will share</dt>
          <dd>Every recipe ({recipeCount} there now), the week and what is at home, so your shopping lists match. Everyone can change and delete them. Ticks and things you add to the list yourself stay on your own phone.</dd>
        </div>
        <div>
          <dt>They will see</dt>
          <dd>Your name, and where you sign in</dd>
        </div>
        <div>
          <dt>What you have now</dt>
          <dd>Is put away, and comes back if you leave. You then get a copy of the shared recipes too.</dd>
        </div>
      </dl>
      {own > 0 && (
        <label className="check">
          <input type="checkbox" checked={bring} onChange={(event) => setBring(event.target.checked)} />
          <span>Bring {own === 1 ? "a copy of my recipe" : `copies of my ${count(own, "recipe")}`}</span>
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="join-buttons">
        <button className="btn" disabled={joining} onClick={() => void say(() => join(token, bring))}>
          {joining ? "Joining…" : "Join the household"}
        </button>
        <button
          className="btn soft"
          disabled={joining}
          onClick={() => {
            dropInvitation();
            go("/", true);
          }}
        >
          No, thanks
        </button>
      </div>
    </>
  );
}
