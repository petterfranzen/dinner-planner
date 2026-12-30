import { readFileSync } from "node:fs";
import type { Household, Photo } from "../src/types";
import { expect, test as base, type Page } from "@playwright/test";

/** Wednesday, so there are days both behind and ahead in the week of 2 November 2026. */
export const NOW = new Date("2026-11-04T17:00:00");
export const WEEK = "2026-11-02";
const NEXT_WEEK = "2026-11-09";

const line = (quantity: number | null, unit: string | null, name: string) => ({ quantity, unit, name });
const recipe = (id: number, title: string, servings: number, ingredients: ReturnType<typeof line>[], instructions: string) => ({
  id,
  title,
  servings,
  instructions,
  source_url: null as string | null,
  source_site: null as string | null,
  import_key: null as string | null,
  photo: undefined as Photo | null | undefined,
  ingredients: ingredients.map((i, n) => ({ id: id * 100 + n, raw_text: i.name, ...i })),
});

export const recipes = () => [
  recipe(1, "Ugnslax med potatis", 4, [line(600, "g", "laxfilé"), line(900, "g", "potatis"), line(1, null, "citron"), line(null, null, "salt")], "Rosta potatisen i 20 minuter.\nLägg på laxen och baka i 12 minuter."),
  recipe(2, "Linssoppa", 2, [line(3, "dl", "röda linser"), line(1, null, "gul lök"), line(2, "klyfta", "vitlök")], "Koka allt i 25 minuter."),
  recipe(3, "Pannkakor", 4, [line(3, "dl", "vetemjöl"), line(6, "dl", "mjölk"), line(3, null, "ägg")], "Vispa smeten.\nStek pannkakorna."),
];

type Entry = { day_of_week: number; meal_type: string; recipe_id: number | null; servings_override: number | null; note: string | null };
type Answer = { status?: number; json: unknown; headers?: Record<string, string> };

export interface Server {
  writes: { method: string; path: string; body: any; query?: string }[];
  /** Answers given instead of the usual ones, by "METHOD /api/path". */
  answers: Record<string, Answer>;
  recipes: ReturnType<typeof recipes>;
  week: Entry[];
  nextWeek: Entry[];
  pantry: string[];
  signedIn: boolean;
  user: { id: number; provider: string; displayName: string };
  /** Who this person shares with, and what the invitation "good-token" says. */
  household: Household;
  /** This week's ticks and own items, and the household they are of. */
  shop: { household: number; ticks: string[]; bought: Record<string, unknown[]>; about?: Record<string, unknown>; items: { id: string; text: string; ticked: boolean }[] };
  /** Milliseconds before each answer. */
  delay: number;
}

export const photoAt = (path: string, credit: Photo["credit"] = null): Photo => ({ small: path, large: path, dish: null, cropped: false, width: 1500, height: 1000, credit });
export const SOUP = readFileSync(new URL("./fixtures/soup.webp", import.meta.url));

export const memberOf = (name: string, provider: string, you = false) => ({ name, provider, joinedAt: "2026-10-01T10:00:00.000Z", you });
/** Changes with the content, as the server's does. */
export const versionOf = (content: object) => {
  const { version: _, ...rest } = content as { version?: string };
  return `v${[...JSON.stringify(rest)].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
};

const dinner = (day: number, recipe_id: number | null, note: string | null = null): Entry => ({ day_of_week: day, meal_type: "dinner", recipe_id, servings_override: null, note });

/** Answers /api from memory, the way the real one does for these calls. */
export async function serve(page: Page): Promise<Server> {
  const server: Server = { writes: [], answers: {}, recipes: recipes(), week: [dinner(2, 1), dinner(3, 2), dinner(4, null, "Eating out: Mormor")], nextWeek: [], pantry: ["salt"], signedIn: true, user: { id: 1, provider: "google", displayName: "Kim Test" }, household: { members: [memberOf("Kim Test", "google", true)], invites: [], canLeave: false }, shop: { household: 1, ticks: [], bought: {}, items: [] }, delay: 0 };
  const entriesOf = (week: string) => (week === WEEK ? server.week : week === NEXT_WEEK ? server.nextWeek : []);
  const full = (week: string) => (e: Entry) => {
    const found = server.recipes.find((r) => r.id === e.recipe_id);
    return { id: e.day_of_week + 1, week_start_date: week, ...e, recipe_title: found?.title ?? null, recipe_servings: found?.servings ?? null, version: versionOf(e) };
  };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [method, path] = [request.method(), url.pathname];
    const body = /json/.test(request.headers()["content-type"] ?? "") ? request.postDataJSON() : null;
    if (method !== "GET") server.writes.push({ method, path, body, ...(url.search.length > 1 && /photo/.test(path) && { query: url.search }) });
    if (server.delay) await new Promise((done) => setTimeout(done, server.delay));
    const instead = server.answers[`${method} ${path}`];
    if (instead) return route.fulfill(instead);
    if (path === "/api/auth/providers") return route.fulfill({ json: { providers: [{ id: "google", name: "Google" }, { id: "github", name: "GitHub" }] } });
    if (path === "/api/auth/me") return route.fulfill(server.signedIn ? { json: server.user } : { status: 401, json: { error: "Sign in" } });
    if (path === "/api/recipes" && method === "GET") return route.fulfill({ json: server.recipes.map(({ ingredients, instructions, ...r }) => ({ ...r, ingredient_count: ingredients.length })) });
    if (path === "/api/recipes" && method === "POST") {
      const same = body.importKey && server.recipes.find((r) => r.import_key === body.importKey);
      if (same) return route.fulfill({ status: 200, json: same });
      const saved = { ...recipe(50 + server.recipes.length, body.title, body.servings, body.ingredients, body.instructions), source_url: body.sourceUrl ?? null, source_site: body.sourceUrl ? new URL(body.sourceUrl).hostname.replace(/^www\./, "") : null, import_key: body.importKey ?? null, photo: server.recipes[0]?.photo === undefined ? undefined : null };
      server.recipes.push(saved);
      return route.fulfill({ status: 201, json: saved });
    }
    const one = path.match(/^\/api\/recipes\/(\d+)$/);
    if (one) {
      const found = server.recipes.find((r) => r.id === Number(one[1]));
      const seen = method === "PUT" ? body.version : url.searchParams.get("version");
      if (found && method !== "GET" && seen && seen !== versionOf(found))
        return route.fulfill({ status: 409, json: { error: "Someone changed this recipe while you had it open.", current: { ...found, version: versionOf(found) } } });
      if (method === "PUT") delete body.version;
      if (method === "DELETE") server.recipes = server.recipes.filter((r) => r !== found);
      if (method === "PUT" && found) Object.assign(found, body);
      return method === "DELETE" ? route.fulfill({ status: 204 }) : route.fulfill(found ? { json: { ...found, version: versionOf(found) } } : { status: 404, json: { error: "Not found" } });
    }
    const photo = path.match(/^\/api\/recipes\/(\d+)\/photo(\/crop|\/dish)?$/);
    if (photo) {
      const found = server.recipes.find((r) => r.id === Number(photo[1]))!;
      if (method === "GET") return route.fulfill({ body: SOUP, contentType: "image/webp" });
      if (photo[2] === "/crop") found.photo = { ...found.photo!, dish: path.replace("crop", "dish"), cropped: true };
      else found.photo = method === "PUT" ? { ...photoAt(path, url.searchParams.has("site") ? { site: url.searchParams.get("site")!, url: url.searchParams.get("url")! } : null), cropped: url.searchParams.has("radius") } : null;
      return method === "PUT" ? route.fulfill({ json: found.photo }) : route.fulfill({ status: 204 });
    }
    if (path === "/api/meal-plan/move") {
      const on = (day: number) => (e: Entry) => e.day_of_week === day && e.meal_type === "dinner";
      const [from, to] = [server.week.find(on(body.fromDay)), server.week.find(on(body.toDay))];
      const stale = (seen: unknown, now?: Entry) => seen !== undefined && seen !== (now ? versionOf(now) : null);
      if (stale(body.fromVersion, from) || stale(body.toVersion, to))
        return route.fulfill({ status: 409, json: { error: "Someone changed this day while you had it open.", current: { from: from ? full(body.week)(from) : null, to: to ? full(body.week)(to) : null } } });
      if (from) from.day_of_week = body.toDay;
      if (to) to.day_of_week = body.fromDay;
      return route.fulfill({ json: { from: to ? full(body.week)(to) : null, to: from ? full(body.week)(from) : null } });
    }
    const slot = path.match(/^\/api\/meal-plan\/([\d-]+)\/(\d)\/(\w+)$/);
    if (slot) {
      const [, week, day, meal] = slot;
      const now = server.week.find((e) => e.day_of_week === Number(day) && e.meal_type === meal);
      const seen = method === "PUT" ? body.version : (url.searchParams.get("version") ?? undefined);
      if (seen !== undefined && seen !== (now ? versionOf(now) : null) && (now || method === "PUT"))
        return route.fulfill({ status: 409, json: { error: "Someone changed this day while you had it open.", current: now ? full(week)(now) : null } });
      server.week = server.week.filter((e) => !(e.day_of_week === Number(day) && e.meal_type === meal));
      if (method === "DELETE") return route.fulfill({ status: 204 });
      const entry = { day_of_week: Number(day), meal_type: meal, recipe_id: body.recipeId, servings_override: body.servingsOverride, note: body.note };
      server.week.push(entry);
      return route.fulfill({ json: full(week)(entry) });
    }
    const planned = path.match(/^\/api\/meal-plan\/planned\/(\d+)$/);
    if (planned) {
      const at = (day: number) => new Date(Date.parse(WEEK) + day * 86_400_000).toISOString().slice(0, 10);
      const meals = server.week.filter((e) => e.recipe_id === Number(planned[1])).map((e) => ({ date: at(e.day_of_week), mealType: e.meal_type }));
      return route.fulfill({ json: { meals: meals.filter((m) => m.date >= url.searchParams.get("from")!).sort((a, b) => a.date.localeCompare(b.date)) } });
    }
    if (path === "/api/meal-plan") {
      const week = url.searchParams.get("week")!;
      return route.fulfill({ json: { weekStartDate: week, entries: entriesOf(week).map(full(week)) } });
    }
    if (path === "/api/shopping-list/pantry") {
      if (method === "PUT") server.pantry = [...server.pantry.filter((n) => n !== body.name), ...(body.have ? [body.name] : [])];
      return route.fulfill({ json: method === "PUT" ? { have: body.have } : { names: server.pantry } });
    }
    if (path === "/api/shopping-list/state") {
      const week = url.searchParams.get("week")!;
      const shop = week === WEEK ? server.shop : { household: server.shop.household, ticks: [], bought: {}, items: [] };
      if (body && body.household !== shop.household) return route.fulfill({ status: 409, json: { error: "Another household", moved: true } });
      for (const op of body?.ops ?? []) {
        if (op.type === "tick") {
          shop.ticks = [...shop.ticks.filter((key) => key !== op.key), ...(op.ticked ? [op.key] : [])];
          if (op.ticked && op.bought?.length) shop.bought[op.key] = op.bought;
          else delete shop.bought[op.key];
          shop.about = { ...shop.about, [op.key]: op.ticked ? op.about : undefined };
        } else if (op.type === "removeItem") shop.items = shop.items.filter((item) => item.id !== op.id);
        else {
          const same = shop.items.find((item) => item.id === op.id);
          if (same) Object.assign(same, { text: op.text, ticked: op.ticked });
          else shop.items.push({ id: op.id, text: op.text, ticked: op.ticked });
        }
      }
      return route.fulfill({ json: { weekStartDate: week, ...shop } });
    }
    if (path === "/api/shopping-list") {
      const week = url.searchParams.get("week")!;
      const planned = entriesOf(week).flatMap((e) => server.recipes.filter((r) => r.id === e.recipe_id));
      const items = new Map<string, { name: string; quantity: number | null; unit: string | null; category: string }>();
      for (const { name, quantity, unit } of planned.flatMap((r) => r.ingredients)) {
        const same = items.get(`${name}/${unit}`);
        if (same) same.quantity = same.quantity === null || quantity === null ? null : same.quantity + quantity;
        else items.set(`${name}/${unit}`, { name, quantity, unit, category: /lök|potatis|citron/.test(name) ? "Produce" : "Other" });
      }
      return route.fulfill({ json: { weekStartDate: week, items: [...items.values()] } });
    }
    if (path === "/api/household") return route.fulfill({ json: server.household });
    if (path === "/api/household/invites") {
      const invite = { id: server.household.invites.length + 1, createdBy: server.user.displayName, createdAt: NOW.toISOString(), expiresAt: "2026-11-11T17:00:00.000Z" };
      server.household.invites.push(invite);
      return route.fulfill({ status: 201, json: { id: invite.id, token: `token-${invite.id}`, expiresAt: invite.expiresAt } });
    }
    const invite = path.match(/^\/api\/household\/invites\/(\d+)$/);
    if (invite) {
      server.household.invites = server.household.invites.filter((i) => i.id !== Number(invite[1]));
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/household/invites/lookup" || path === "/api/household/join") {
      if (body.token !== "good-token") return route.fulfill({ status: 404, json: { error: "This invitation is no longer valid. Ask for a new link." } });
      if (path.endsWith("lookup"))
        return route.fulfill({ json: { invitedBy: { name: "Alex Prov", provider: "github" }, members: ["Alex Prov", "Mika"], recipeCount: 1, expiresAt: "2026-11-11T17:00:00.000Z", alreadyMember: false } });
      server.household = { members: [memberOf("Alex Prov", "github"), memberOf("Mika", "google"), memberOf("Kim Test", "google", true)], invites: [], canLeave: true };
      server.recipes = [recipe(90, "Alex gryta", 4, [line(400, "g", "nötkött")], "Koka i 90 minuter.")];
      server.week = [dinner(2, 90)];
      server.pantry = [];
      server.shop = { household: 2, ticks: [], bought: {}, items: [] };
      return route.fulfill({ json: { household: server.household, recipesCopied: body.bringRecipes ? 3 : 0 } });
    }
    if (path === "/api/household/leave") {
      server.household = { members: [memberOf("Kim Test", "google", true)], invites: [], canLeave: false };
      server.recipes = recipes();
      server.week = [dinner(2, 2)];
      server.shop = { household: 1, ticks: [], bought: {}, items: [] };
      return route.fulfill({ json: { household: server.household, recipesCopied: 1, recipesLeftBehind: 0 } });
    }
    return route.fulfill({ status: 500, json: { error: `Unexpected: ${method} ${path}` } });
  });
  return server;
}

/** Every test runs under nginx's Content-Security-Policy, and fails on a breach of it or a script error. */
export const test = base.extend<{ server: Server }>({
  server: [
    async ({ page }, use) => {
      const wrong: string[] = [];
      page.on("pageerror", (error) => wrong.push(error.message));
      page.on("console", (message) => /Content Security Policy|Warning:/.test(message.text()) && wrong.push(message.text()));
      page.on("request", (request) => /^(?:data:|http:\/\/localhost)/.test(request.url()) || wrong.push(`Third party: ${request.url()}`));
      await page.clock.install({ time: NOW });
      await use(await serve(page));
      expect(wrong).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const SIZES = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

/** What a thumb needs: 44 px both ways, for everything on the page that isn't a link inside a sentence. */
export async function expectThumbSized(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a, input, textarea, summary")]
      // A day's button covers the whole day, with ::after.
      .filter((el) => !el.closest("p") && !el.matches(".skip, .day-open"))
      // A checkbox is tapped anywhere on its label.
      .map((el) => ({ name: el.getAttribute("aria-label") ?? el.textContent, box: ((el.matches("[type=checkbox]") && el.closest("label")) || el).getBoundingClientRect() }))
      .filter(({ box }) => box.width > 2 && (box.height < 43.5 || box.width < 43.5))
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
  expect(small).toEqual([]);
  // And a name for everyone who can't see the icon.
  for (const role of ["button", "link", "textbox", "checkbox"] as const) await expect(page.getByRole(role, { name: /^$/ })).toHaveCount(0);
}

export const expectNoSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
