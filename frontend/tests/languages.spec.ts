import type { Page } from "@playwright/test";
import { en } from "../src/i18n/en";
import { sv } from "../src/i18n/sv";
import { expect, memberOf, test, type Server } from "./kitchen";

/** The app in Swedish and in English: all of it, for each person, and changed at once. */

type Lang = "sv" | "en";
const LANGS: Lang[] = ["sv", "en"];

/** Every text that is the same each time, by its place in the catalogue. */
function plainTexts(texts: object, at = ""): Map<string, string> {
  const found = new Map<string, string>();
  for (const [key, value] of Object.entries(texts)) {
    if (typeof value === "string") found.set(`${at}${key}`, value);
    else if (value && typeof value === "object") for (const [k, v] of plainTexts(value, `${at}${key}.`)) found.set(k, v);
  }
  return found;
}
const TEXTS = { sv: plainTexts(sv), en: plainTexts(en) };

/** Names, the same in both. */
const named = (text: string) => text.replace(/Dinner planner|BBC Good Food|https?:\S+/gi, "");

/** The household's own words, which stay as they are whatever the app speaks. */
const own = (server: Server, lang: Lang) => {
  server.signedIn = true;
  if (lang === "sv") {
    server.week[2].note = "Eating out: Mormor"; // how it is stored in both
    return;
  }
  const names = ["Baked salmon", "Lentil soup", "Pancakes"];
  const foods = [["salmon", "potatoes", "lemon", "salt"], ["red lentils", "onion", "garlic"], ["flour", "milk", "eggs"]];
  server.recipes.forEach((recipe, i) => {
    recipe.title = names[i];
    recipe.instructions = "Bake it for 20 minutes.\nServe.";
    recipe.ingredients.forEach((line, n) => Object.assign(line, { name: foods[i][n], raw_text: foods[i][n], unit: line.unit === "g" ? "g" : null }));
  });
  server.week[2].note = "Eating out: Grandma";
};

const ENGLISH = /\b(?:the|your?|and|with|this|that|of|for|from|week|day|recipes?|add|remove|save|undo|shopping|dinner|breakfast|steps?|serves|minutes?|today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|close|menu|sign)\b/i;
const SWEDISH = /[åäöÅÄÖ]|\b(?:och|att|det|den|din|med|inte|till|som|av|vecka|dag|recept|spara|ta bort|dela|middag|steg|portion(?:er)?|minuter|idag|imorgon|(?:mån|tis|ons|tors|fre|lör|sön)dag|meny|logga)\b/i;

/** What can be read or is read aloud, apart from the name of the other language. */
const said = (page: Page) =>
  page.evaluate(() => {
    const found = [document.title];
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const parent = words.currentNode.parentElement!;
      if (!parent.closest("script, style, .segments button[lang]")) found.push(words.currentNode.textContent!);
    }
    for (const el of document.querySelectorAll("*"))
      for (const name of ["aria-label", "placeholder", "title", "alt", "aria-roledescription", "aria-description", "aria-valuetext"]) found.push(el.getAttribute(name) ?? "");
    for (const el of document.querySelectorAll<HTMLInputElement>("input, textarea")) found.push(el.value);
    return found.map((text) => text.trim()).filter(Boolean);
  });

async function expectOnly(page: Page, lang: Lang, where: string) {
  const other = lang === "sv" ? "en" : "sv";
  const same = new Set(TEXTS[lang].values());
  const wrong = new Set([...TEXTS[other].values()].filter((text) => !same.has(text)));
  const foreign = lang === "sv" ? ENGLISH : SWEDISH;
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  expect.soft((await said(page)).filter((text) => wrong.has(text) || foreign.test(named(text))), where).toEqual([]);
}

/** Before the page's own code, as someone's earlier choice would be. */
const speak = (page: Page, lang: Lang) => page.addInitScript((l) => localStorage.setItem("dinner:language", l), lang);

const PATHS = ["/", "/?week=2026-11-09", "/?week=2026-10-26", "/shopping", "/recipes", "/recipes/1", "/recipes/1/cook", "/recipes/1/edit", "/add", "/add/file", "/add/ours", "/privacy", "/recipes/99"];

test("no text is missing or left in the other language's catalogue", () => {
  expect([...TEXTS.sv.keys()].sort()).toEqual([...TEXTS.en.keys()].sort());
  expect(TEXTS.sv.size).toBeGreaterThan(200);
  expect([...TEXTS.sv].filter(([, text]) => ENGLISH.test(named(text)))).toEqual([]);
  expect([...TEXTS.en].filter(([, text]) => SWEDISH.test(named(text)))).toEqual([]);
});

for (const lang of LANGS) {
  test.describe(`all in ${lang}`, () => {
    test.beforeEach(async ({ page, server }) => {
      await speak(page, lang);
      own(server, lang);
    });

    test("every page", async ({ page }) => {
      for (const path of PATHS) {
        await page.goto(path);
        await expect(page.locator("h1").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        await expectOnly(page, lang, path);
      }
    });

    test("signed out, invited, and with nothing yet", async ({ page, server }) => {
      server.signedIn = false;
      for (const path of ["/", "/?login=failed", "/join#good-token", "/privacy"]) {
        await page.goto(path);
        await expect(page.locator("h1").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        await expectOnly(page, lang, path);
      }
      server.signedIn = true;
      Object.assign(server, { recipes: [], week: [] });
      for (const path of ["/", "/shopping", "/recipes"]) {
        await page.goto(path);
        await expect(page.locator("h1").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        await expectOnly(page, lang, `${path}, empty`);
      }
    });

    test("the settings, with others in the household", async ({ page, server }) => {
      server.household.members.push(memberOf("Mika", "github"));
      server.household.invites.push({ id: 1, createdBy: "Mika", createdAt: "2026-11-04T10:00:00.000Z", expiresAt: "2026-11-11T17:00:00.000Z" });
      server.household.canLeave = true;
      await page.goto("/");
      await page.getByRole("button", { name: { sv, en }[lang].account.settings }).click();
      const buttons = page.getByRole("dialog").getByRole("button");
      await expect(buttons.first()).toBeVisible();
      await expectOnly(page, lang, "settings");
      expect(server.writes).toEqual([]);
    });

    test("everything that opens", async ({ page }) => {
      test.setTimeout(240_000);
      // Presses each button that opens something, on a page of its own.
      for (const path of ["/", "/shopping", "/recipes", "/recipes/1", "/recipes/1/cook", "/recipes/1/edit", "/add", "/add/ours"]) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const buttons = page.locator("main button:visible, .top button:visible");
        const count = Math.min(await buttons.count(), 30);
        for (let i = 0; i < count; i++) {
          if (i) await page.goto(path);
          const button = buttons.nth(i);
          if (!(await button.waitFor({ timeout: 3000 }).then(() => true, () => false))) break; // the first loading had more
          if ((await button.getAttribute("lang")) ?? (await button.isDisabled())) continue;
          const name = (await button.getAttribute("aria-label")) ?? (await button.textContent());
          await button.click({ timeout: 2000 }).catch(() => undefined);
          await expectOnly(page, lang, `${path}: ${name}`);
        }
      }
    });
  });
}

const choose = (page: Page, name: "Svenska" | "English") => page.getByRole("button", { name, exact: true }).click();

test.describe("the first visit", () => {
  for (const [browser, lang, heading] of [["sv-SE", "sv", "Den här veckan"], ["sv", "sv", "Den här veckan"], ["en-GB", "en", "This week"], ["de-DE", "en", "This week"]] as const) {
    test.describe(browser, () => {
      test.use({ locale: browser });
      test("follows the browser, from the first drawing", async ({ page }) => {
        // Every language the page has while it has something to read.
        await page.addInitScript(() => {
          const seen: string[] = [];
          Object.assign(window, { seen });
          new MutationObserver(() => document.querySelector("#root")?.textContent && seen.push(document.documentElement.lang)).observe(document, { childList: true, subtree: true, attributes: true });
        });
        await page.goto("/");
        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await expect(page.getByText(heading).first()).toBeAttached();
        expect(new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen))).toEqual(new Set([lang]));
        expect(await page.evaluate(() => localStorage.getItem("dinner:language"))).toBeNull(); // nothing is stored until someone chooses
      });
    });
  }
});

test("chosen before signing in, it is still there after, after a reload, and after signing out", async ({ page, server }) => {
  server.signedIn = false;
  await page.goto("/");
  await choose(page, "Svenska");
  await expect(page.getByRole("link", { name: "Fortsätt med Google" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  server.signedIn = true;
  await page.goto("/");
  await expect(page.locator(".top nav").getByRole("link", { name: "Recept", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Inställningar" }).click();
  await expect(page.getByRole("button", { name: "Svenska", exact: true })).toHaveAttribute("aria-pressed", "true");
  await choose(page, "English");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(server.writes).toEqual([]); // it is this person's own, on this device
});

test("another tab changes too, without losing what is typed there", async ({ page, context, server }) => {
  await page.goto("/recipes/1/edit");
  await page.getByLabel("Name of the dish").fill("Mormors lax");
  const other = await context.newPage();
  await other.goto("/privacy");
  await choose(other, "Svenska");
  await expect(page.locator("html")).toHaveAttribute("lang", "sv");
  await expect(page.getByLabel("Rättens namn")).toHaveValue("Mormors lax");
  expect(server.writes).toEqual([]);
});

test("recipes keep their own language, for those who listen and for hyphens", async ({ page }) => {
  await speak(page, "en");
  await page.goto("/recipes/1");
  await expect(page.getByRole("heading", { name: "Ugnslax med potatis" })).toBeVisible();
  expect(await page.getByText("Ugnslax med potatis").first().evaluate((el) => el.closest("[lang]")!.getAttribute("lang"))).toBe("sv");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("starters come in the language chosen, and one that is there counts in both", async ({ page, server }) => {
  await speak(page, "sv");
  await page.goto("/add/ours");
  const card = (title: string) => page.locator(".starters button").filter({ hasText: title });
  await card("Kalops").click();
  await page.getByRole("button", { name: "Lägg till 1 recept" }).click();
  await expect(card("Kalops")).toBeDisabled();
  expect(server.recipes.at(-1)).toMatchObject({ title: "Kalops" });
  expect(server.recipes.at(-1)!.instructions).toMatch(/[åäö]/);
  server.recipes[0].title = "Swedish potato hash"; // from before the recipes had keys
  await page.addInitScript(() => localStorage.setItem("dinner:language", "en"));
  await page.reload();
  await expect(card("Swedish beef stew")).toBeDisabled();
  await expect(card("Swedish potato hash")).toBeDisabled();
  await card("Pea soup").click();
  await page.getByRole("button", { name: "Add 1 recipe" }).click();
  await expect(card("Pea soup")).toBeDisabled();
  expect(server.recipes.at(-1)!.instructions).not.toMatch(/[åäö]/);
});

test("the server is asked for its messages and its file in the same language", async ({ page }) => {
  await speak(page, "sv");
  const asked: (string | undefined)[] = [];
  page.on("request", (r) => void (/\/api\/(?!auth\/)/.test(r.url()) && r.resourceType() === "fetch" && asked.push(r.headers()["accept-language"])));
  await page.goto("/shopping");
  await page.waitForLoadState("networkidle");
  expect(new Set(asked)).toEqual(new Set(["sv"]));
});
