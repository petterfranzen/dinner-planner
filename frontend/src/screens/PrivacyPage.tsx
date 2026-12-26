import { Bench, Loose } from "../plate/Loose";
import { Wordmark } from "../ui/Wordmark";

const AROUND = ["citron", "tomat", "basilika", "rödlök", "champinjon", "morot", "chili", "vitlök", "paneer", "broccoli"];

/**
 * The privacy page at /privacy. Rendered without a sign-in, straight from the
 * client, so it is readable before anyone logs in (Google asks for one on the
 * OAuth consent screen). What it says mirrors what the code actually does;
 * change this page if the code changes.
 */
export function PrivacyPage() {
  return (
    <div className="privacy">
      <Loose foods={AROUND} places={12} />
      <header>
        <a href="/" aria-label="Dinner planner, start page">
          <Wordmark />
        </a>
      </header>

      <main>
        <h1>Privacy</h1>
        <p className="lead">
          Dinner Planner is a small weekly meal planner. This page explains, in plain words, what it stores, what
          cookies it uses, and how to remove everything. It only describes what the app really does.
        </p>

        <section aria-labelledby="stored">
          <h2 id="stored">What is stored</h2>
          <p>Signing in with Google or GitHub gives the app only what it needs to recognise you:</p>
          <ul>
            <li>which provider you signed in with (Google or GitHub);</li>
            <li>your account id at that provider;</li>
            <li>the display name the provider shows for you.</li>
          </ul>
          <p>Your email address is never requested or stored.</p>
          <p>What you make in the app is stored for your household. That is only you, until you share it with someone:</p>
          <ul>
            <li>the recipes you add by hand or import from a link, a copied page or a file;</li>
            <li>
              the photos you put on recipes. The server keeps two smaller copies and a small painted version, which it makes itself, and not the file you sent. What a camera writes in
              the file, such as the place, the time and the model, is removed;
            </li>
            <li>your weekly meal plans;</li>
            <li>the pantry items you mark as &ldquo;have it&rdquo;;</li>
            <li>
              what you tick on the shopping list, with the amount and the time, and what you write on it yourself. It is deleted
              about 8 weeks after the week the list was for.
            </li>
          </ul>
          <p>If you share a household, the app also stores who is in it and since when.</p>
          <p>
            While you are signed in, the server also keeps a session record: a random token, of which only a one-way
            hash is stored, so a copy of the database holds no usable sign-in.
          </p>
        </section>

        <section aria-labelledby="household">
          <h2 id="household">Sharing a household</h2>
          <p>Nobody sees what you make unless you invite them or join them. If you do:</p>
          <ul>
            <li>
              everyone in the household sees, changes and deletes the same recipes with their photos, weekly plans, pantry marks and shopping lists. Nobody else can open the photos. They also
              see your display name, whether you sign in with Google or GitHub, and when you joined;
            </li>
            <li>
              an invitation is a link that works once, for 7 days, and can be taken back. The server keeps only a one-way
              hash of it, who made it and when. Anyone who has the link and signs in sees the names of those in the household, how
              many recipes there are, and where the person who invited them signs in, before saying yes;
            </li>
            <li>
              what you had before you joined stays stored for you, out of sight, and the others don&rsquo;t see it. You can choose to bring
              copies of your recipes, and the others keep those if you leave;
            </li>
            <li>
              when you leave, you get copies of the shared recipes, photos included. The others get copies too if they leave, also of photos you added. Nobody can remove
              someone else from the household.
            </li>
          </ul>
        </section>

        <section aria-labelledby="cookies">
          <h2 id="cookies">Cookies</h2>
          <p>The app sets two first-party cookies, both needed to sign in. The app sets no others.</p>
          <ul>
            <li>
              <strong>Session cookie</strong> (<code>__Host-dp_sid</code>) &mdash; keeps you signed in for up to 7 days.
              It is httpOnly, Secure and SameSite=Lax, and holds a random token, not personal data.
            </li>
            <li>
              <strong>Sign-in attempt cookie</strong> (<code>__Host-dp_oauth</code>) &mdash; exists only during a sign-in
              and is deleted on the way back; it expires after 10 minutes.
            </li>
          </ul>
          <p>
            No advertising or analytics. Cloudflare, which passes the traffic on (see below), may set a security cookie
            of its own.
          </p>
        </section>

        <section aria-labelledby="device">
          <h2 id="device">Kept in your browser</h2>
          <p>
            So that the shopping list and your recipes work without a connection, this browser keeps a copy of them. It
            also keeps what you tick or write on the shopping list until the server has it, kitchen timers that
            are running, recipes you haven&rsquo;t saved yet, and your choice of light or dark. Signing out removes all of it except the choice of light or dark. If you are signed
            out because a week has passed, it stays, so that an unsaved recipe is still there when you sign in again.
          </p>
          <p>
            If you open an invitation, this tab remembers it while you sign in. It is gone when you have answered, when you
            sign out, or when you close the tab.
          </p>
          <p>
            Recipe photos you have looked at are kept in the browser&rsquo;s ordinary cache, like pictures from any site. Signing out
            doesn&rsquo;t empty that cache; clearing your browsing data does.
          </p>
        </section>

        <section aria-labelledby="hosting">
          <h2 id="hosting">Hosting and server logs</h2>
          <p>
            The app runs on a server at Hetzner, and all traffic to it passes through Cloudflare. Like most web servers,
            it logs each request: the time, the address opened, your IP address and your browser type. The logs are used
            to keep the app running and safe. They have a small fixed size, and new entries push out the oldest ones.
          </p>
          <p>
            When you import a recipe from a link, the server fetches the page itself, so that site sees the server and not you. Text
            you paste is read on this server and not kept; only the recipe you save is. A file of recipes is read in your browser, and only the recipes you save are sent. Your
            data is not sold, and not given to anyone but the people you share a household with.
          </p>
        </section>

        <section aria-labelledby="backups">
          <h2 id="backups">Backups</h2>
          <p>
            The server keeps a daily backup of its database and keeps the newest 14 &mdash; about two weeks. It also keeps the
            copies it made before the last 5 updates of the app. So when you delete something, photos too, it disappears from the
            live database at once, but a copy may still sit in a backup taken before that. It is gone from the daily ones after about
            two weeks, and from the others after 5 more updates.
          </p>
        </section>

        <section aria-labelledby="delete">
          <h2 id="delete">Deleting everything</h2>
          <p>
            Sign in, open your settings (the person at the top), and press <strong>Delete my account</strong>. That removes your
            account and everything it owns &mdash; your recipes and their photos, meal plans, pantry marks, shopping lists and sessions &mdash; in one
            step, and it cannot be undone. Signing out ends the session on this device.
          </p>
          <p>
            If you share a household, you leave it. The recipes, photos, plans, pantry marks and shopping lists you share stay with the others, also the
            ones you added. If you had something of your own before you joined, it is removed. To take a shared recipe away for everyone, delete it first.
          </p>
        </section>

        <section aria-labelledby="contact">
          <h2 id="contact">Contact</h2>
          <p>
            The app is a personal project by the maker of <a href="https://marblehouse.tech">marblehouse.tech</a>. For questions about your data, or a copy of it, write to{" "}
            <a href="mailto:privacy@marblehouse.tech">privacy@marblehouse.tech</a>.
          </p>
        </section>
        <Bench from={2} />
      </main>
    </div>
  );
}
