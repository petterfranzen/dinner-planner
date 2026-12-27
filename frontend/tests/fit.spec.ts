import type { Page } from "@playwright/test";
import { expect, test } from "./kitchen";
import { badText, brokenWithoutHyphen, brokenWords, longNames } from "./longNames";

/** Small screens, large text, a phone on its side, and pages with something missing. */

const PATHS = ["/", "/?week=2026-11-09", "/shopping", "/recipes", "/recipes/1", "/recipes/1/cook", "/recipes/1/edit", "/add", "/add/file", "/add/ours", "/privacy"];

/** Controls and text past the screen's edges. The recipe filters scroll sideways on purpose. */
const cutOff = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("a, button, input, textarea, h1, h2, h3, p, strong")]
      .filter((e) => !e.closest(".loose, .art, .hidden, .filters"))
      .filter((e) => {
        const box = e.getBoundingClientRect();
        return box.width > 0 && (box.right > innerWidth + 1 || box.left < -1);
      })
      .map((e) => `${e.tagName} ${e.textContent}`),
  );

/** Parts of the top bar and the page's heading that lie on top of each other. */
const covered = (page: Page) =>
  page.evaluate(() =>
    [".top > *", ".top nav > *", ".page-head > *"].flatMap((group) => {
      const parts = [...document.querySelectorAll(group)].filter((e) => getComputedStyle(e).position !== "fixed" && e.getBoundingClientRect().height > 0);
      const boxes = parts.map((e) => {
        const words = document.createRange();
        words.selectNodeContents(e);
        return words.getBoundingClientRect();
      });
      return parts.flatMap((e, i) =>
        parts.slice(i + 1).flatMap((other, j) => {
          const [a, b] = [boxes[i], boxes[i + 1 + j]];
          const over = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
          return over ? [`${e.className || e.textContent} / ${other.className || other.textContent}`] : [];
        }),
      );
    }),
  );

/** The first words of the page that reach into a button of the top bar. A letter is smaller than its box, hence the 2 px. */
const underTheBar = (page: Page) =>
  page.evaluate(() => {
    const buttons = [...document.querySelectorAll(".top a, .top button")].filter((e) => !e.closest("nav") || getComputedStyle(e.closest("nav")!).position !== "fixed");
    return [...document.querySelectorAll(".hand, h1")].flatMap((e) => {
      const words = document.createRange();
      words.selectNodeContents(e);
      const a = words.getBoundingClientRect();
      return buttons.filter((button) => {
        const b = button.getBoundingClientRect();
        return a.height > 0 && b.height > 0 && Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
      }).map((button) => `${e.textContent} / ${button.textContent}`);
    });
  });

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [name, width, height, text] of [["a 320 px phone", 320, 640, 100], ["double text size", 390, 844, 200], ["double text size at 320 px", 320, 640, 200], ["a phone on its side", 844, 390, 100], ["double text size on a computer", 1280, 800, 200], ["double text size on a tablet", 900, 1200, 200]] as const)
  for (const lang of ["en", "sv"] as const)
  test(`nothing is cut off with ${name}, in ${lang}`, async ({ page, server }) => {
    server.recipes[0].ingredients[0].name = "vetemjölstortillabröd";
    server.recipes[0].instructions = "Rör i Västerbottensost, låt sjuda.\nBaka i 12 minuter.";
    server.recipes[1].title = "Citronpastasallad";
    server.pantry = ["salt", "potatis", "vetemjölstortillabröd"];
    await page.setViewportSize({ width, height });
    // As a reader sets it in the browser, so that it is there from the first drawing.
    await page.addInitScript((size) => document.documentElement?.style.setProperty("font-size", `${size}%`), text);
    await page.addInitScript((l) => localStorage.setItem("dinner:language", l), lang);
    for (const path of PATHS) {
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeAttached();
      if (path.startsWith("/?") || path === "/") await expect(page.locator(".day").first()).toBeVisible();
      if (path === "/shopping") await expect(page.locator(".items li").first()).toBeVisible();
      if (path === "/add/ours") await expect(page.locator(".starters li").first()).toBeVisible();
      if (path === "/recipes/1") await expect(page.getByText("Västerbottensost")).toBeVisible();
      await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), text);
      expect.soft(await cutOff(page), path).toEqual([]);
      expect.soft(await sideways(page), path).toBeLessThanOrEqual(0);
      expect.soft(await covered(page), path).toEqual([]);
      expect.soft(await underTheBar(page), path).toEqual([]);
      // Not every browser can hyphenate Swedish.
      await page.evaluate(() => document.styleSheets[0].insertRule("* { hyphens: manual !important }"));
      expect.soft(await cutOff(page), `${path} without hyphenation`).toEqual([]);
      expect.soft(await sideways(page), `${path} without hyphenation`).toBeLessThanOrEqual(0);
    }
    await page.goto("/");
    await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), text);
    await page.getByRole("button", { name: /account|settings|inställningar/i }).first().click();
    const sheet = page.locator("dialog");
    await expect(sheet.getByText("Kim Test").first()).toBeVisible();
    expect.soft(await cutOff(page), "settings").toEqual([]);
    expect.soft(await sheet.evaluate((d) => d.scrollWidth - d.clientWidth), "settings").toBeLessThanOrEqual(0);
    // Before anyone is signed in, where the languages are chosen on the page.
    server.signedIn = false;
    for (const path of ["/", "/join#good-token", "/join#old"]) {
      await page.goto("/privacy");
      await page.goto(path);
      await expect(page.getByRole("button", { name: "Svenska" })).toBeVisible();
      await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), text);
      expect.soft(await cutOff(page), `${path}, signed out`).toEqual([]);
      expect.soft(await sideways(page), `${path}, signed out`).toBeLessThanOrEqual(0);
    }
  });

test("on its side a phone shows the shopping list, not the box to add to it", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/shopping");
  await expect(page.locator(".items li").first()).toBeVisible();
  await expect(page.locator(".add-item")).toHaveCSS("position", "static");
  expect((await page.locator(".top nav").boundingBox())!.height).toBeLessThan(50);
  await page.getByLabel("Add something else").fill("2 l mjölk");
  await page.keyboard.press("Enter");
  await expect(page.locator(".items").getByText("mjölk")).toBeVisible();
});

for (const width of [320, 360, 390])
  test(`the days to move to are thumb-sized at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("/");
    await page.locator(".day-open").first().click();
    const boxes = await page.locator(".move-days button").evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map(({ width, height }) => Math.min(width, height)));
    expect(boxes).toHaveLength(7);
    expect(Math.min(...boxes)).toBeGreaterThanOrEqual(44);
  });

test("the initial fits its plate, large or small", async ({ page, server }) => {
  server.recipes[1].title = "Steak tartare";
  server.recipes[1].ingredients = server.recipes[1].ingredients.slice(0, 1);
  server.recipes[1].ingredients[0].name = "råbiff";
  server.week = [];
  await page.goto("/");
  await page.getByRole("button", { name: "Choose a dinner" }).click();
  const small = page.locator("dialog .art", { has: page.locator(".initial") }).first();
  await expect(small).toBeVisible();
  const [plate, letter] = [await small.boundingBox(), await small.locator(".initial span").boundingBox()];
  expect(letter!.height).toBeLessThan(plate!.height * 0.6);
  expect(letter!.height).toBeGreaterThan(plate!.height * 0.25);
});

test("a recipe without steps doesn't offer cooking", async ({ page, server }) => {
  server.recipes[0].instructions = "";
  await page.goto("/");
  await page.getByRole("link", { name: "See the recipe" }).click();
  await expect(page.getByText("No steps written down.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Start cooking" })).toHaveCount(0);
  await page.goto("/recipes/1/cook");
  await expect(page).toHaveURL(/\/recipes\/1$/);
  await expect(page.getByText("No steps written down.")).toBeVisible();
});

test("editing a recipe that no longer exists says so", async ({ page }) => {
  await page.goto("/recipes/99/edit");
  await expect(page.getByRole("heading", { level: 1, name: "That recipe is gone" })).toBeVisible();
});

test("a name guessed from the text is pointed out, one from the page isn't", async ({ page, server }) => {
  server.answers["POST /api/recipes/draft"] = { json: { title: "Meny", servings: 4, instructions: "Vispa.", ingredients: [{ name: "ägg", quantity: 3, unit: null }], shortenedIngredients: 0, leftOut: [] } };
  await page.goto("/add");
  await page.getByLabel(/Paste a link/).fill("Meny\nPannkakor\n3 ägg\nVispa.");
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect(page.getByText("The name was taken from the text: Meny.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "New recipe" })).toBeAttached();
  await page.getByRole("button", { name: "Throw away" }).click();
  await page.getByLabel(/Paste a link/).fill('<script type="application/ld+json">{"@type":"Recipe","name":"Meny"}</script>');
  await page.getByRole("button", { name: "Read the recipe" }).click();
  await expect(page.getByText("Not saved yet.")).toBeVisible();
  await expect(page.getByText("The name was taken")).toHaveCount(0);
});

test("a message in a sheet leaves the last choice free", async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  server.answers["DELETE /api/recipes/1"] = { status: 500, json: { error: "No" } };
  await page.goto("/recipes/1");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: "Delete recipe" }).click();
  await page.getByRole("button", { name: "Delete it" }).click();
  const message = page.locator("dialog .toast");
  await expect(message).toBeVisible();
  await page.waitForTimeout(400);
  await page.locator("dialog").evaluate((d) => d.scrollTo(0, d.scrollHeight));
  const [choice, toast] = [await page.getByRole("button", { name: "Keep it" }).boundingBox(), await message.boundingBox()];
  expect(choice!.y + choice!.height).toBeLessThanOrEqual(toast!.y);
});

test("the page doesn't jump when the week arrives", async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as any).jumped = 0;
    new PerformanceObserver((list) => list.getEntries().forEach((e: any) => ((window as any).jumped += e.value))).observe({ type: "layout-shift", buffered: true });
  });
  server.delay = 300;
  await page.goto("/");
  await expect(page.locator(".to-shop")).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).jumped)).toBeLessThan(0.1);
});

/** Every page and sheet with something long on it, and what to wait for. */
const LONG: [name: string, path: string, ready: string, press?: RegExp][] = [
  ["week", "/", ".day"],
  ["shopping", "/shopping", ".items li"],
  ["recipes", "/recipes", ".menu li"],
  ["recipe", "/recipes/1", ".method li"],
  ["cooking", "/recipes/1/cook", ".cook-text"],
  ["privacy", "/privacy", "h1"],
  ["a day", "/", ".day", /./],
  ["choosing a dinner", "/", ".day", /^Choose/],
  ["account", "/", ".day", /account|settings/i],
  ["sign-in", "/", ".sign-in h1"],
];

/**
 * Large text comes in several kinds. "browser" is the reader's font size, which rem and the breakpoints follow. "letters" is a zoom
 * of the text alone, as in Safari and Firefox: the letters grow and the layout doesn't. "root" grows rem but not the breakpoints.
 */
for (const [width, height, large] of [[390, 844, null], [320, 640, null], [1280, 800, null], [390, 844, "browser"], [1280, 800, "browser"], [390, 844, "root"], [390, 844, "letters"], [1280, 800, "letters"]] as const)
  test(`long names can be read at ${width} px${large ? ` with double text size (${large})` : ""}`, async ({ page, server }) => {
    longNames(server);
    await page.setViewportSize({ width, height });
    if (large === "browser") await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    for (const [name, path, ready, press] of LONG) {
      server.signedIn = name !== "sign-in";
      await page.goto(path);
      await expect(page.locator(ready).first()).toBeVisible();
      if (press) {
        await (name === "a day" ? page.locator(".day-open") : page.getByRole("button", { name: press })).first().click();
        await expect(page.locator("dialog[open]")).toBeVisible();
      }
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => document.styleSheets[0].insertRule("* { animation: none !important; transition: none !important }"));
      if (large === "letters")
        await page.evaluate(() => {
          const all = [...document.querySelectorAll<HTMLElement>("body, body *")].filter((e) => e.style).map((e) => [e, parseFloat(getComputedStyle(e).fontSize)] as const);
          for (const [e, size] of all) e.style.setProperty("font-size", `${size * 2}px`, "important");
        });
      if (large === "root") await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
      if (large !== "letters") expect.soft(await brokenWithoutHyphen(page), `${name}, hyphens`).toEqual([]);
      // Not every browser can hyphenate Swedish. A very long word may then break near its end.
      await page.evaluate(() => document.styleSheets[0].insertRule("* { hyphens: manual !important }"));
      expect.soft(await badText(page), name).toEqual([]);
      if (large !== "letters") expect.soft(await brokenWords(page, 8), `${name}, words in one piece`).toEqual([]);
      if (name === "choosing a dinner") {
        const room = await page.locator(".shortcuts button").evaluateAll((all) =>
          all.map((button) => {
            const words = document.createRange();
            words.selectNodeContents(button);
            const [a, b] = [words.getBoundingClientRect(), button.getBoundingClientRect()];
            return Math.min(a.left - b.left, b.right - a.right);
          }),
        );
        expect.soft(Math.min(...room), "labels stay off the button's edges").toBeGreaterThanOrEqual(3);
      }
      if (name === "a day") {
        const gap = await page.locator(".sheet-hero").evaluate((hero) => {
          const art = hero.querySelector(".art")!.getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(hero.querySelector("h2")!);
          const title = words.getBoundingClientRect();
          return art.width === 0 || art.top >= title.bottom ? 0 : art.left - title.right;
        });
        expect.soft(gap, "the title stays off the picture").toBeGreaterThanOrEqual(0);
      }
    }
  });

test("icons grow with the text", async ({ page }) => {
  await page.goto("/shopping");
  const icon = page.locator(".shop-tools .icon").first();
  await expect(icon).toBeVisible();
  const before = (await icon.boundingBox())!.height;
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  expect((await icon.boundingBox())!.height).toBeCloseTo(before * 2, 0);
});

/** What a hyphenation dictionary does, for browsers without one: it lets long words break here. */
const softHyphens = (page: Page) =>
  page.evaluate(() => {
    for (const name of document.querySelectorAll(".item-name")) {
      const walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) (walker.currentNode as Text).data = (walker.currentNode as Text).data.replace(/\p{L}{3}(?=\p{L}{3})/gu, "$&\u00ad");
    }
  });

for (const dictionary of ["the browser's own", "a", "no"])
  for (const [width, size] of [[320, 100], [390, 100], [320, 200]])
    test(`on the shopping list an amount moves down before a word is broken, at ${width} px and ${size}% with ${dictionary} dictionary`, async ({ page, server }) => {
      longNames(server);
      server.recipes[1].title = "Slow-roasted cauliflower";
      server.pantry = [];
      const long = width === 320 ? ["vetemjölstortillabröd", "körsbärstomatkonserver"] : ["västerbottensostsåsblandning"];
      const names = [...long, "gul lök", "färska körsbärstomater på kvist", "salt"];
      for (const recipe of server.recipes)
        recipe.ingredients = names.map((name, n) => ({ ...server.recipes[0].ingredients[0], id: recipe.id * 100 + n, raw_text: name, name, quantity: name === "salt" ? null : 200, unit: name === "gul lök" ? null : "g" }));
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/shopping");
      await expect(page.locator(".items li")).toHaveCount(names.length);
      await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), size);
      if (dictionary === "no") await page.evaluate(() => document.styleSheets[0].insertRule("* { hyphens: manual !important }"));
      if (dictionary === "a") await softHyphens(page);
      await page.evaluate(() => document.fonts.ready);
      const rows = await page.locator(".items li").evaluateAll((all) =>
        all.map((li) => {
          const [words, name, amount] = [".item-words", ".item-name", ".item-amount"].map((part) => li.querySelector<HTMLElement>(part)!);
          return { text: name.textContent!.replace(/\u00ad/g, ""), room: words.clientWidth, below: amount.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1 };
        }),
      );
      const broken = await brokenWords(page);
      // How wide each word is in one piece, to know which ones may break at all.
      const tooWide = await page.locator(".item-name").evaluateAll((all) =>
        all.flatMap((name) => {
          const pen = document.createElement("canvas").getContext("2d")!;
          return [...name.querySelectorAll<HTMLElement>("[lang], small")].flatMap((part) => {
            const s = getComputedStyle(part);
            pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
            pen.letterSpacing = s.letterSpacing;
            return part.textContent!.replace(/\u00ad/g, "").split(/[^\p{L}\d]+/u).filter((word) => pen.measureText(word).width > name.closest<HTMLElement>(".item-words")!.clientWidth - 2);
          });
        }),
      );
      const needless = broken.map((word) => word.replace("|", "").replace(/\u00ad/g, "")).filter((word) => !tooWide.some((wide) => wide.includes(word)));
      expect(needless).toEqual([]);
      if (size === 100) {
        expect(broken).toEqual([]);
        for (const name of long) expect(rows.find((row) => row.text.toLowerCase().startsWith(name)), name).toMatchObject({ below: true });
        expect(rows.find((row) => row.text.startsWith("Gul lök"))).toMatchObject({ below: false });
      }
      // The box to add to the list has its own placeholder, which is cut at the largest size.
      expect((await badText(page)).filter((bad) => !bad.startsWith("cut: Add "))).toEqual([]);
      // In the basket every word is struck through, the long ones too.
      await page.locator(".items button", { hasText: /^V.*400/ }).first().click();
      await expect(page.locator(".basket .whole").first()).toHaveCSS("text-decoration-line", "line-through");
    });
