import { afterAll, beforeEach, describe, expect, it } from "@jest/globals";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrate } from "../src/migrate.js";

// A database written by the version before per-user data must migrate without
// losing a row, survive a crash at any point, and still work with that
// version afterwards, because a rollback lands it on the migrated file.

// The pre-per-user schema, exactly as it shipped before this change.
const OLD_SCHEMA = `
CREATE TABLE IF NOT EXISTS recipe (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    servings        REAL NOT NULL DEFAULT 4,
    instructions    TEXT NOT NULL DEFAULT '',
    source_url      TEXT,
    source_site     TEXT,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS recipe_ingredient (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id       INTEGER NOT NULL REFERENCES recipe(id) ON DELETE CASCADE,
    position        INTEGER NOT NULL DEFAULT 0,
    raw_text        TEXT NOT NULL,
    quantity        REAL,
    unit            TEXT,
    name            TEXT NOT NULL,
    category        TEXT NOT NULL DEFAULT 'Other'
);
CREATE TABLE IF NOT EXISTS meal_plan_entry (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    week_start_date     TEXT NOT NULL,
    day_of_week         INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    meal_type           TEXT NOT NULL DEFAULT 'dinner',
    recipe_id           INTEGER REFERENCES recipe(id) ON DELETE SET NULL,
    servings_override   REAL,
    note                TEXT,
    UNIQUE (week_start_date, day_of_week, meal_type)
);
CREATE TABLE IF NOT EXISTS pantry_have (
    name    TEXT PRIMARY KEY,
    have    INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS user (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    provider          TEXT NOT NULL,
    provider_subject  TEXT NOT NULL,
    display_name      TEXT NOT NULL,
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (provider, provider_subject)
);
CREATE TABLE IF NOT EXISTS session (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    token       TEXT NOT NULL UNIQUE,
    expires_at  TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-migration-test-"));
let dir = "";
let file = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(root, "db-"));
  file = path.join(dir, "old.sqlite3");
  const old = open(file);
  old.exec(OLD_SCHEMA);
  old.exec(`
    INSERT INTO recipe (title) VALUES ('Legacy stew'), ('Legacy pie');
    INSERT INTO meal_plan_entry (week_start_date, day_of_week, meal_type, recipe_id) VALUES ('2026-11-02', 2, 'dinner', 1);
    INSERT INTO pantry_have (name, have) VALUES ('onion', 1), ('salt', 0);
  `);
  old.close();
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function open(target: string, options?: Database.Options) {
  const db = new Database(target, options);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}

const schemaOf = (db: Database.Database) => db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();
const legacyRows = (db: Database.Database) => ({
  recipes: db.prepare("SELECT id, title FROM recipe ORDER BY id").all(),
  plan: db.prepare("SELECT week_start_date, day_of_week, meal_type, recipe_id FROM meal_plan_entry").all(),
  pantry: db.prepare("SELECT name, have FROM pantry_have ORDER BY name").all(),
});
const LEGACY_ROWS = {
  recipes: [{ id: 1, title: "Legacy stew" }, { id: 2, title: "Legacy pie" }],
  plan: [{ week_start_date: "2026-11-02", day_of_week: 2, meal_type: "dinner", recipe_id: 1 }],
  pantry: [{ name: "onion", have: 1 }, { name: "salt", have: 0 }],
};

describe("migrating a database from before per-user data", () => {
  it("keeps every row, owned by nobody, and is a no-op the second time", () => {
    const db = open(file);
    migrate(db);
    const schema = schemaOf(db);
    expect(legacyRows(db)).toEqual(LEGACY_ROWS);
    expect(db.prepare("SELECT DISTINCT user_id FROM recipe").all()).toEqual([{ user_id: null }]);

    migrate(db);
    expect(schemaOf(db)).toEqual(schema);
    expect(legacyRows(db)).toEqual(LEGACY_ROWS);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    db.close();
  });

  it("recovers from a crash at any statement", () => {
    const before = open(file);
    const oldSchema = schemaOf(before);
    before.close();

    // Copying the files as each statement starts gives what a killed process
    // would have left on disk at that point.
    const crashes: string[] = [];
    let recording = false;
    const db = open(file, {
      verbose: () => {
        if (!recording) return;
        const crash = path.join(dir, `crash-${crashes.length}.sqlite3`);
        fs.copyFileSync(file, crash);
        if (fs.existsSync(`${file}-wal`)) fs.copyFileSync(`${file}-wal`, `${crash}-wal`);
        crashes.push(crash);
      },
    });
    recording = true;
    migrate(db);
    recording = false;
    const newSchema = schemaOf(db);
    db.close();

    expect(crashes.length).toBeGreaterThan(5);
    for (const crash of crashes) {
      const restarted = open(crash);
      expect(schemaOf(restarted)).toEqual(oldSchema); // all or nothing
      migrate(restarted);
      expect(schemaOf(restarted)).toEqual(newSchema);
      expect(legacyRows(restarted)).toEqual(LEGACY_ROWS);
      restarted.close();
    }
  });

  it("leaves the previous version able to start and save", () => {
    const db = open(file);
    migrate(db);
    // That version's startup and its writes, word for word.
    db.exec(OLD_SCHEMA);
    const upsert = db.prepare(
      `INSERT INTO meal_plan_entry (week_start_date, day_of_week, meal_type, recipe_id, servings_override, note)
     VALUES (@week, @day, @mealType, @recipeId, @servingsOverride, @note)
     ON CONFLICT (week_start_date, day_of_week, meal_type)
     DO UPDATE SET recipe_id = @recipeId, servings_override = @servingsOverride, note = @note`,
    );
    const slot = { week: "2026-11-02", day: 2, mealType: "dinner", servingsOverride: null, note: null };
    upsert.run({ ...slot, recipeId: 2 });
    upsert.run({ ...slot, day: 3, recipeId: 1 });
    db.prepare("INSERT INTO recipe (title, servings, instructions, source_url, source_site) VALUES ('New', 4, '', NULL, NULL)").run();
    db.prepare("INSERT INTO pantry_have (name, have) VALUES (?, 1)").run("rice");
    db.prepare("DELETE FROM recipe WHERE id = ?").run(1);

    // ...and this version picks up what it wrote.
    migrate(db);
    expect(db.prepare("SELECT day_of_week, recipe_id FROM meal_plan_entry ORDER BY day_of_week").all()).toEqual([
      { day_of_week: 2, recipe_id: 2 },
      { day_of_week: 3, recipe_id: null },
    ]);
    db.close();
  });
});

describe("migrating a database from before painted dishes", () => {
  it("keeps the photos, which then wait for their pictures", () => {
    const db = open(file);
    migrate(db);
    db.exec(`
      DROP TABLE dish; DROP TABLE recipe_photo;
      CREATE TABLE recipe_photo (recipe_id INTEGER PRIMARY KEY REFERENCES recipe(id) ON DELETE CASCADE, photo_id INTEGER NOT NULL REFERENCES photo(id));
      INSERT INTO photo (id, hash, width, height, bytes, small, large) VALUES (7, 'h', 1, 1, 2, 's', 'l');
      INSERT INTO recipe_photo VALUES (1, 7);
    `);
    migrate(db);
    migrate(db);
    expect(db.prepare("SELECT * FROM recipe_photo").all()).toEqual([{ recipe_id: 1, photo_id: 7, crop: null, credit: null }]);
    expect(db.prepare("SELECT * FROM dish").all()).toEqual([]);
    db.close();
  });

  it("keeps those painted before they had a look, as the first one", () => {
    const db = open(file);
    migrate(db);
    db.exec(`
      ALTER TABLE dish DROP COLUMN style;
      INSERT INTO photo (id, hash, width, height, bytes, small, large) VALUES (7, 'h', 1, 1, 2, 's', 'l');
      INSERT INTO dish (photo_id, crop, hash, bytes, file) VALUES (7, '', 'd', 1, 'f');
    `);
    migrate(db);
    migrate(db);
    expect(db.prepare("SELECT * FROM dish").all()).toEqual([{ photo_id: 7, crop: "", hash: "d", bytes: 1, file: "f", style: 1 }]);
    db.close();
  });

  it("keeps what was ticked before a tick said what it was about", () => {
    const db = open(file);
    migrate(db);
    db.exec(`
      ALTER TABLE shopping_tick DROP COLUMN about;
      INSERT INTO shopping_tick (week_start_date, key, ticked, bought, at) VALUES ('2026-11-02', 'ris', 1, '[]', 5);
    `);
    migrate(db);
    migrate(db);
    expect(db.prepare("SELECT key, ticked, bought, about, at FROM shopping_tick").all()).toEqual([{ key: "ris", ticked: 1, bought: "[]", about: null, at: 5 }]);
    db.close();
  });
});

// The version before households keeps each user's rows under their own id, and
// knows nothing of the triggers. After a rollback it must still find them, and
// must not take a shared household's recipes along with a deleted account.
describe("rolling back from households to the version before", () => {
  const titles = (db: Database.Database, user: number) =>
    db.prepare("SELECT title FROM recipe r WHERE r.user_id IS ? ORDER BY id").pluck().all(user);

  function sharedDatabase() {
    const db = open(file);
    migrate(db);
    db.exec(`
      INSERT INTO user (id, provider, provider_subject, display_name) VALUES (1, 'google', 'a', 'Anna'), (2, 'github', 'b', 'Bo');
      INSERT INTO household (id, owner_id) VALUES (10, 1), (20, 2);
      INSERT INTO household_member (user_id, household_id) VALUES (1, 10), (2, 10);
      INSERT INTO recipe (id, user_id, title) VALUES (101, 1, 'Shared soup'), (102, 2, 'Bo alone');
      INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, recipe_id) VALUES (1, '2026-11-02', 1, 101), (2, '2026-11-02', 1, 102);
      INSERT INTO user_pantry_have (user_id, name) VALUES (1, 'salt'), (2, 'salt');
      INSERT INTO shopping_tick (user_id, week_start_date, key, ticked, at) VALUES (1, '2026-11-02', 'salt', 1, 1);
      INSERT INTO shopping_item (user_id, week_start_date, item_id, text, ticked, at) VALUES (1, '2026-11-02', 'x', 'Coffee', 0, 1);
    `);
    return db;
  }

  it("shows each person the rows under their own id, and new ones are there after upgrading again", () => {
    const db = sharedDatabase();
    expect(titles(db, 1)).toEqual(["Shared soup"]);
    expect(titles(db, 2)).toEqual(["Bo alone"]);
    // That version's writes, for someone who signs up meanwhile and for Anna.
    db.prepare(
      `INSERT INTO user (provider, provider_subject, display_name) VALUES (?, ?, ?)
       ON CONFLICT (provider, provider_subject) DO UPDATE SET display_name = excluded.display_name RETURNING id`,
    ).get("google", "c", "Cy");
    db.prepare("INSERT INTO recipe (user_id, title, servings, instructions, source_url, source_site) VALUES (?, ?, 4, '', NULL, NULL)").run(1, "Meanwhile");
    migrate(db);
    expect(titles(db, 1)).toEqual(["Shared soup", "Meanwhile"]);
    db.close();
  });

  it("keeps the shared household when its first member deletes their account there", () => {
    const db = sharedDatabase();
    db.prepare("DELETE FROM user WHERE id = ?").run(1); // word for word
    const owner = db.prepare("SELECT owner_id FROM household WHERE id = 10").pluck().get() as number;
    expect(db.prepare("SELECT provider, display_name FROM user WHERE id = ?").get(owner)).toEqual({ provider: "household", display_name: "" });
    expect(titles(db, owner)).toEqual(["Shared soup"]);
    expect(db.prepare("SELECT user_id, recipe_id FROM user_meal_plan_entry ORDER BY id").all()).toEqual([
      { user_id: owner, recipe_id: 101 },
      { user_id: 2, recipe_id: 102 },
    ]);
    expect(db.prepare("SELECT COUNT(*) FROM user_pantry_have").pluck().get()).toBe(2);
    for (const table of ["shopping_tick", "shopping_item"]) {
      expect(db.prepare(`SELECT user_id FROM ${table}`).pluck().all()).toEqual([owner]);
    }
    // Nobody else is in the other one, so it goes with its person.
    db.prepare("DELETE FROM user WHERE id = ?").run(2);
    expect(titles(db, 2)).toEqual([]);
    expect(db.prepare("SELECT id FROM household").pluck().all()).toEqual([10]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.close();
  });
});
