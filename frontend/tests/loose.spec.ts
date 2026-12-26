import type { Page } from "@playwright/test";
import { looseFrom, loosePicture } from "../src/plate/render";
import { expect, expectNoSidewaysScroll, SIZES, test } from "./kitchen";
import { longNames } from "./longNames";

/** Loose ingredients: they decorate, and never get in the way. */

const PATHS = ["/", "/?week=2026-11-16", "/recipes", "/recipes/1", "/recipes/99", "/shopping?week=2026-11-16", "/add", "/privacy", "/join"];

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
    return [...document.querySelectorAll<HTMLElement>(".loose [data-shown], .bench img")].flatMap((piece) => {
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
