import express from "express";
import type { AddressInfo } from "node:net";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ShoppingListItem } from "../src/types.js";
import { toCsv, toPlainText } from "../src/services/icaExport.js";
import { inSwedish, say, speakTheirLanguage } from "../src/messages.js";
import { textError } from "../src/services/textLimits.js";

describe("messages in Swedish", () => {
  it("fills in what the English one said", () => {
    expect(inSwedish(say("A recipe can serve {max} at most.", { max: 99 }))).toBe("Ett recept kan vara för högst 99 personer.");
    expect(inSwedish(textError("Recipe title", "x".repeat(301), 300)!)).toBe("Receptets namn är för lång text (högst 300 tecken).");
  });

  it("reads several in a row, and one that begins like another", () => {
    const why = say("{site} doesn't let this app fetch its recipes.", { site: "www.example.com" });
    const how = say('Open the recipe in your own browser, copy it, and paste it under "Paste a copied recipe".');
    expect(inSwedish(`${why} ${how}`)).toBe(
      "www.example.com låter inte appen hämta recept. Öppna receptet i din egen webbläsare, kopiera det och klistra in texten här i stället.",
    );
    expect(inSwedish("Too many requests at once - try again in a moment.")).toMatch(/^Det blev för mycket/);
  });

  it("leaves what it doesn't know, and is not slow about it", () => {
    expect(inSwedish("week must be a date (YYYY-MM-DD)")).toBeNull();
    expect(inSwedish("")).toBeNull();
    const started = Date.now();
    expect(inSwedish(`${"is too long ".repeat(5000)}!`)).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("has every sentence the code answers with", () => {
    // Those said through say() are checked by the type check; this finds the ones that aren't.
    const files = readdirSync(join(process.cwd(), "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(30);
    const missing = files.flatMap((file) => {
      const code = readFileSync(join(process.cwd(), "src", file), "utf8");
      return [...code.matchAll(/(?:error: |(?:RecipeImportError|HouseholdError|ShoppingFullError|NoRoom)\((?:\d+, )?)["`]([A-Z][^"`]+)["`]/g)].map((m) => m[1]);
    });
    // Only another site's page, or a faulty client, is told these.
    expect(missing.sort()).toEqual(["Cross-origin request rejected", expect.stringMatching(/^The part to show must be/)]);
  });
});

describe("the exported shopping list", () => {
  const items = [
    { name: "mjölk", quantity: 1.5, unit: "l", category: "Dairy" },
    { name: "pasta, färsk", quantity: 500, unit: "g", category: "Pantry" },
  ] as ShoppingListItem[];

  it("is in the language asked for, with the names as they were written", () => {
    expect(toPlainText(items, "sv")).toBe("Inköpslista\n\nMejeri och ägg\n--------------\n[ ] mjölk  (1,50 l)\n\nSkafferi\n--------\n[ ] pasta, färsk  (500 g)\n");
    expect(toCsv(items, "sv")).toBe('Avdelning,Vara,Mängd,Enhet\nMejeri och ägg,mjölk,1.5,l\nSkafferi,"pasta, färsk",500,g\n');
    expect(toPlainText(items)).toMatch(/^Shopping list\n\nDairy/);
  });
});

describe("an answer", () => {
  it("is in the language the app asks for, and English for everyone else", async () => {
    const app = express();
    app.use(speakTheirLanguage);
    app.get("/full", (_req, res) => void res.status(409).json({ error: say("This household is full."), moved: true }));
    app.get("/odd", (_req, res) => void res.status(400).json({ error: "week must be a date" }));
    app.get("/fine", (_req, res) => void res.json({ error: say("This household is full.") }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const ask = async (path: string, language?: string) => {
      const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: language ? { "Accept-Language": language } : {} });
      return (await answer.json()) as { error: string };
    };
    try {
      expect(await ask("/full", "sv")).toEqual({ error: "Hushållet är fullt.", moved: true });
      expect(await ask("/full", "sv-SE,sv;q=0.9,en;q=0.8")).toMatchObject({ error: "Hushållet är fullt." });
      expect(await ask("/full?lang=en", "sv")).toMatchObject({ error: "This household is full." });
      for (const language of ["en", "de", undefined]) expect(await ask("/full", language)).toMatchObject({ error: "This household is full." });
      expect((await ask("/odd", "sv")).error).toMatch(/^Servern förstod inte/);
      expect((await ask("/odd", "en")).error).toBe("week must be a date");
      expect((await ask("/fine", "sv")).error).toBe("This household is full."); // not a refusal
    } finally {
      server.close();
    }
  });
});
