import type { Page } from "@playwright/test";
import { looseFrom, loosePicture } from "../src/plate/render";
import { expect, expectNoSidewaysScroll, SIZES, test } from "./kitchen";
import { longNames } from "./longNames";

/** Loose ingredients: they decorate, and never get in the way. */

const PATHS = ["/", "/?week=2026-11-16", "/recipes", "/recipes/1", "/recipes/99", "/shopping?week=2026-11-16", "/add", "/add/ours", "/privacy", "/join"];

/** Shown ingredients whose drawing reaches into words, a control or a plate. Fixed bars lie above them by design. */
const inTheWay = (page: Page) =>
  page.evaluate(() => {
    const fixed = (e: Element | null): boolean => !!e && (["fixed", "sticky"].includes(getComputedStyle(e).position) || fixed(e.parentElement));
    const things: [string, DOMRect, boolean?][] = [];
    const walker = document.createTreeWalker(document.getElementById("root")!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (!node.data.trim() || node.parentElement!.closest(".hidden, .art") || fixed(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) things.push([node.data, box]);
    }
    for (const e of document.querySelectorAll("a, button, input, textarea, .plate")) if (!fixed(e)) things.push([e.className || e.tagName, e.getBoundingClientRect(), e.matches(".plate:not(.painted)") || getComputedStyle(e).borderRadius === "50%"]);
    return [...document.querySelectorAll<HTMLElement>(".loose [data-shown], .bench span")].flatMap((piece) => {
      const box = piece.getBoundingClientRect();
      // The part of a bench that didn't fit is cut off.
      const bench = piece.closest(".bench")?.getBoundingClientRect();
      if (bench && box.top >= bench.bottom) return [];
      const [x, y, r] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2, piece.offsetWidth / 2];
      return things
        .filter(([, b, round]) => b.width > 0 && (round
          ? Math.hypot(x - (b.left + b.right) / 2, y - (b.top + b.bottom) / 2) - b.width / 2
          : Math.hypot(x - Math.min(Math.max(x, b.left), b.right), y - Math.min(Math.max(y, b.top), b.bottom))) < r)
        .map(([name]) => `${(piece.dataset.place ?? "bench")} / ${name}`);
    });
  });

for (const { width, height, text } of [...SIZES.map((size) => ({ ...size, text: 100 })), { width: 390, height: 844, text: 200 }, { width: 1280, height: 800, text: 200 }, { width: 900, height: 1200, text: 100 }, { width: 320, height: 640, text: 100 }])
  for (const long of [false, true])
    test(`ingredients touch no text or control at ${width} px and ${text}%${long ? ", with long names" : ""}`, async ({ page, server }) => {
      if (long) longNames(server);
      await page.setViewportSize({ width, height });
      for (const path of PATHS) {
        await page.goto(path);
        await expect(page.locator(".loose, .bench").first()).toBeAttached();
        // Larger text while the page is open: what no longer fits has to go.
        if (text > 100) await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), text);
        await expect.poll(() => inTheWay(page), path).toEqual([]);
        await expectNoSidewaysScroll(page);
      }
    });

test("they are shown where there is room, and hidden from screen readers", async ({ page }) => {
  for (const { width, height } of SIZES) {
    await page.setViewportSize({ width, height });
    for (const path of ["/", "/recipes/1", "/recipes/99", "/shopping?week=2026-11-16", "/join"]) {
      await page.goto(path);
      await expect.poll(() => page.locator(".loose [data-shown]").count(), `${path} at ${width}`).toBeGreaterThanOrEqual(2);
    }
  }
  await page.goto("/recipes");
  await expect(page.locator(".bench")).toBeInViewport();
  for (const path of PATHS) {
    await page.goto(path);
    await expect(page.locator(".loose, .bench").first()).toBeAttached();
    await expect(page.locator(":is(.loose, .bench):not([aria-hidden=true])")).toHaveCount(0);
  }
});

test("the shopping list and the cooking steps stay plain", async ({ page }) => {
  await page.goto("/shopping");
  await expect(page.locator(".items li").first()).toBeVisible();
  await expect(page.locator(".loose, .bench")).toHaveCount(0);
  await page.goto("/recipes/1/cook");
  await expect(page.locator(".cook-text")).toBeVisible();
  await expect(page.locator(".loose, .bench")).toHaveCount(0);
});

test("a search that starts to match again takes the ingredients with it", async ({ page }) => {
  await page.goto("/recipes");
  await page.getByRole("searchbox").fill("xyzzy");
  await expect(page.locator(".none .loose [data-shown]").first()).toBeVisible();
  await page.getByRole("button", { name: "Show all recipes" }).click();
  await expect(page.locator(".loose")).toHaveCount(0);
});

test("the added ingredients are found in Swedish and English", () => {
  for (const [names, piece] of [[["gröna bönor", "green beans"], "greenbeans"], [["paneer"], "paneer"], [["salladslök", "spring onions"], "springonion"], [["pak choi"], "pakchoi"], [["nudlar", "noodles"], "noodles"]] as [string[], string][])
    for (const name of names) {
      expect(looseFrom([name]) as string[], name).toContain(piece);
      expect(loosePicture(looseFrom([name])[0])).toMatch(/^data:image\/svg/);
    }
});

test("the welcome page has ingredients that keep clear, at every size", async ({ page, server }) => {
  server.recipes = [];
  server.week = [];
  for (const { width, height } of SIZES)
    for (const text of [100, 200]) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Welcome, Kim" })).toBeVisible();
      await page.evaluate((size) => (document.documentElement.style.fontSize = `${size}%`), text);
      await expect.poll(() => inTheWay(page), `${width} at ${text}%`).toEqual([]);
      if (text === 100) await expect(page.locator(".loose [data-shown]").first()).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
});

test("nothing drifts for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/join");
  await expect(page.locator(".loose [data-shown]").first()).toBeVisible();
  const spot = () => page.locator(".loose [data-shown] img").first().boundingBox();
  const before = await spot();
  await page.waitForTimeout(400);
  expect(await spot()).toEqual(before);
});

test.describe("on a phone with a sharp screen", () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 390, height: 844 } });

  test("drawings are laid out at the screen's own resolution, and take the same room", async ({ page }) => {
    await page.goto("/recipes/1");
    for (const [drawing, holder, part] of [[".loose [data-shown] img", ".loose [data-shown]", 1], [".bench img", ".bench span", 1], [".recipe-hero .plate", ".recipe-hero .art", 0.84]] as const) {
      const [img, box] = [page.locator(drawing).first(), page.locator(holder).first()];
      await expect(img).toBeAttached();
      const { laid, seen, room } = await img.evaluate((e: HTMLElement, box) => {
        for (const a of document.getAnimations()) a.cancel();
        const [outer, inner] = [(box as HTMLElement).getBoundingClientRect(), e.getBoundingClientRect()];
        return { laid: e.offsetWidth, seen: [inner.width, inner.x + inner.width / 2, inner.y + inner.height / 2], room: [outer.width, outer.x + outer.width / 2, outer.y + outer.height / 2, (box as HTMLElement).offsetWidth] };
      }, await box.elementHandle());
      expect(Math.abs(laid - room[3] * part * 3), drawing).toBeLessThan(3);
      expect(Math.abs(seen[0] - room[0] * part), drawing).toBeLessThan(2);
      expect(Math.hypot(seen[1] - room[1], seen[2] - room[2]), drawing).toBeLessThan(2);
    }
    await expectNoSidewaysScroll(page);
  });
});

test("no ingredient is met cut in half by the bottom bar", async ({ page, server }) => {
  const cut = () =>
    page.evaluate(() => {
      const bar = Math.min(...[...document.querySelectorAll(".top nav, .welcome-foot")].map((e) => e.getBoundingClientRect().top));
      return [...document.querySelectorAll(".loose [data-shown], .bench span")].filter((e) => {
        const { top, bottom } = e.getBoundingClientRect();
        return top < bar && bottom > bar && getComputedStyle(e).opacity !== "0";
      }).length;
    });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const height of [844, 780, 740, 664]) {
    await page.setViewportSize({ width: 390, height });
    for (const path of ["/", "/recipes/1", "/recipes", "/add", "/add/ours", "/privacy"]) {
      await page.goto(path);
      await expect(page.locator(".bench")).toBeAttached();
      expect(await cut(), `${path} at ${height}`).toBe(0);
    }
  }
  server.recipes = [];
  await page.goto("/add");
  await expect(page.locator(".bench")).toBeAttached();
  // Scrolled to, they come out.
  await page.locator(".bench").evaluate((e) => e.scrollIntoView({ block: "center" }));
  await expect(page.locator(".bench [data-arrived]").first()).toBeInViewport();
});

test("ingredients follow a change to dark mode, where the ink has a light edge", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/join");
  const src = () => page.locator(".loose img").first().getAttribute("src");
  expect(await src()).toContain("url(%23big)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(src).toContain("url(%23edged)");
});

test("the row at the end of a recipe keeps off the plate that stays beside it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/recipes/1");
  await expect(page.locator(".bench")).toBeAttached();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(page.locator(".bench [data-arrived]").first()).toBeInViewport();
  const [row, plate] = await Promise.all([page.locator(".bench").boundingBox(), page.locator(".recipe-hero").boundingBox()]);
  expect(row!.x).toBeGreaterThanOrEqual(plate!.x + plate!.width);
});

test("a recipe ends with its own ingredients, and without a row when too few can be drawn", async ({ page }) => {
  const drawn = () => page.locator(".bench img").evaluateAll((all) => all.map((img) => img.getAttribute("src")));
  await page.goto("/recipes/1");
  await expect(page.locator(".bench")).toBeAttached();
  expect(await drawn()).toEqual(looseFrom(["laxfilé", "potatis", "citron", "salt"]).map((name) => loosePicture(name)));
  // Lentil soup: only the onion and the garlic can be drawn.
  await page.goto("/recipes/2");
  await expect(page.getByRole("heading", { name: "Linssoppa" })).toBeVisible();
  await expect(page.locator(".bench")).toHaveCount(0);
});
