import type { Page } from "@playwright/test";
import { memberOf, type Server } from "./kitchen";

/** Long but realistic: 60 to 70 characters, Swedish compounds, and people who write a lot. */
export function longNames(server: Server): void {
  const [a, b, c] = server.recipes;
  a.title = "Ugnsrostade fläskkotletter med palsternackor och krämig dragonsås";
  a.instructions = "Ugnsrosta palsternackorna i 18 minuter.\nStek fläskkotletterna i 4 minuter på varje sida och låt dem vila.\nRör ihop vetemjölstortillabröd och Västerbottensostsås.";
  const names = ["fläskkotletter", "palsternackor", "Grovkornig dijonsenap med honung", "salt"];
  a.ingredients.forEach((ingredient, n) => (ingredient.raw_text = ingredient.name = names[n]));
  Object.assign(a.ingredients[2], { quantity: 1.5, unit: "msk" });
  b.title = "Slow-roasted cauliflower with ground turmeric and natural yoghurt";
  c.title = "Vetemjölstortillabröd";
  server.week[server.week.length - 1].note = null;
  server.week.push({ day_of_week: 6, meal_type: "dinner", recipe_id: null, servings_override: null, note: "Middag hos farmor och farfar i Skärholmen, ta med efterrätt och regnkläder" });
  server.pantry = ["salt"];
  server.user.displayName = "Maximiliana Wachtmeister-Söderbergsson";
  server.household.members = [memberOf(server.user.displayName, "google", true), memberOf("Bartholomeus Oxenstierna-Lagerkrantz", "github")];
}

/** Words broken in the middle, before letter number `within`: their column is too narrow, or their letters too large. `unasked`: only in text that doesn't ask for hyphens in its language, which every browser can tell. */
export const brokenWords = (page: Page, within = Infinity, unasked = false) =>
  page.evaluate(([within, unasked]) => {
    const root = document.querySelector("dialog[open]") ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const out = new Set<string>();
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.parentElement!.closest("svg, .art, .hidden, .loose, script, style, option") || !node.parentElement!.checkVisibility()) continue;
      if (unasked && getComputedStyle(node.parentElement!).hyphens === "auto" && /^(?:sv|en)/.test(node.parentElement!.closest<HTMLElement>("[lang]")?.lang ?? "")) continue;
      for (const word of node.data.matchAll(/[\p{L}\d\u00ad]{2,}/gu)) {
        const letters = [...word[0]].map((_, i) => {
          const range = document.createRange();
          range.setStart(node, word.index + i);
          range.setEnd(node, word.index + i + 1);
          // The first letter after a hyphen has two boxes: the hyphen's, on the line above, and its own.
          return [...range.getClientRects()].at(-1) ?? range.getBoundingClientRect();
        });
        const first = letters.findIndex((box, i) => i > 0 && box.left < letters[i - 1].left && box.top > letters[i - 1].top + 3);
        if (first > 0 && first < within) out.add(`${word[0].slice(0, first)}|${word[0].slice(first)}`);
      }
    }
    return [...out];
  }, [within, unasked] as const);

/** Chromium has its dictionaries apart from the browser itself, and the one in CI comes without. */
const canHyphenate = (page: Page) =>
  page.evaluate(() => {
    const box = document.body.appendChild(document.createElement("div"));
    box.lang = "sv";
    box.textContent = "vetemjölstortillabröd";
    box.style.cssText = "position: absolute; width: 5em; font-size: 16px; line-height: 20px; hyphens: auto; overflow-wrap: normal";
    const lines = box.offsetHeight / 20;
    box.remove();
    return lines > 1;
  });

/** Words broken without a hyphen: those that don't ask for one, and those that ask but have too little room for it. */
export async function brokenWithoutHyphen(page: Page): Promise<string[]> {
  const unasked = await brokenWords(page, Infinity, true);
  if (!(await canHyphenate(page))) return unasked;
  const all = await brokenWords(page);
  await page.evaluate(() => document.styleSheets[0].insertRule("* { overflow-wrap: normal !important; word-break: normal !important }"));
  const hyphenated = await brokenWords(page);
  await page.evaluate(() => document.styleSheets[0].deleteRule(0));
  return [...new Set([...unasked, ...all.filter((word) => !hyphenated.includes(word))])];
}

/** Words that lie on other words, leave the screen, or are cut by the box they are in. */
export const badText = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector("dialog[open]") ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const lines: { text: string; element: Element; floats: Element | null; box: DOMRect }[] = [];
    const out = new Set<string>();
    const say = (what: string, text: string) => out.add(`${what}: ${text.trim().slice(0, 40)}`);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const element = node.parentElement!;
      if (!node.data.trim() || element.closest("svg, .art, .hidden, .loose, script, style, option") || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(element);
      if (style.clipPath !== "none" || style.textOverflow === "ellipsis") continue;
      let floats: Element | null = null;
      let clipped = false;
      let scrolls = false;
      for (let up: Element | null = element; up && up !== root; up = up.parentElement) {
        const s = getComputedStyle(up);
        if (s.position === "fixed" || s.position === "sticky") floats ??= up;
        if (s.clipPath !== "none") clipped = true;
        if (up.matches(".filters")) scrolls = true;
      }
      if (clipped) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (box.width < 2 || box.height < 2) continue;
        if (!scrolls && (box.right > innerWidth + 1 || box.left < -1)) say("off the screen", node.data);
        // Letters are smaller than their line, and a tilted word's box is larger than the word.
        const inset = element.closest(".hand") ? 0.3 : 0.2;
        lines.push({ text: node.data, element, floats, box: new DOMRect(box.x, box.y + box.height * inset, box.width, box.height * (1 - 2 * inset)) });
      }
    }
    lines.forEach((a, i) =>
      lines.slice(i + 1).forEach((b) => {
        if (a.floats !== b.floats || a.element === b.element) return;
        const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (across > 1 && down > 1) say("on top of each other", `${a.text.trim().slice(0, 18)} / ${b.text.trim().slice(0, 18)}`);
      }),
    );
    for (const field of root.querySelectorAll<HTMLInputElement>("input[placeholder]")) {
      const s = getComputedStyle(field);
      const pen = document.createElement("canvas").getContext("2d")!;
      pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      if (field.clientWidth > 0 && pen.measureText(field.placeholder).width > field.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1) say("cut", field.placeholder);
    }
    const scroller = document.scrollingElement!;
    if (scroller.scrollWidth > innerWidth) say("sideways", `${scroller.scrollWidth - innerWidth} px`);
    if (root !== document.body && root.scrollWidth > root.clientWidth) say("sideways in the sheet", `${root.scrollWidth - root.clientWidth} px`);
    return [...out];
  });
