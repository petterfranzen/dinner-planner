import { afterAll, beforeAll, expect, it } from "@jest/globals";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Proves the additive migration: a database written before per-user data was a
// thing opens, gains the user_id columns, and keeps every row (with a NULL
// owner) - nothing is dropped and the old pantry_have stays until the next
// release. DATA_DIR is set before db.js is imported, so this file builds an
// old-shape database first and only then lets the module migrate it.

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

let dataDir = "";
let db: import("better-sqlite3").Database;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-migration-test-"));
  process.env.DATA_DIR = dataDir;

  const old = new Database(path.join(dataDir, "dinner-planner.sqlite3"));
  old.pragma("foreign_keys = ON");
  old.exec(OLD_SCHEMA);
  old
    .prepare("INSERT INTO recipe (title, servings, instructions) VALUES ('Legacy stew', 4, 'Simmer.')")
    .run();
  old.prepare("INSERT INTO meal_plan_entry (week_start_date, day_of_week, meal_type) VALUES ('2026-11-02', 2, 'dinner')").run();
  old.prepare("INSERT INTO pantry_have (name, have) VALUES ('onion', 1)").run();
  old.close();

  ({ db } = await import("../src/db.js"));
}, 30000);

afterAll(() => {
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const columns = (table: string) =>
  (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

it("adds the user_id column without losing rows", () => {
  expect(columns("recipe")).toContain("user_id");
  expect(columns("meal_plan_entry")).toContain("user_id");

  const recipes = db.prepare("SELECT title, user_id FROM recipe").all() as { title: string; user_id: number | null }[];
  expect(recipes).toEqual([{ title: "Legacy stew", user_id: null }]);

  const plan = db.prepare("SELECT week_start_date, day_of_week, meal_type, user_id FROM meal_plan_entry").all();
  expect(plan).toEqual([{ week_start_date: "2026-11-02", day_of_week: 2, meal_type: "dinner", user_id: null }]);
});

it("copies the legacy pantry into pantry_have_user and keeps the old table", () => {
  expect(columns("pantry_have_user")).toEqual(["user_id", "name", "have"]);
  const copied = db.prepare("SELECT user_id, name, have FROM pantry_have_user").all();
  expect(copied).toEqual([{ user_id: null, name: "onion", have: 1 }]);

  // The issue keeps the old table in place until the next release.
  expect(columns("pantry_have")).toEqual(["name", "have"]);
  expect(db.prepare("SELECT COUNT(*) AS n FROM pantry_have").get()).toEqual({ n: 1 });
});

it("keys meal_plan_entry by user as well as slot", () => {
  const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'meal_plan_entry'").get() as { sql: string }).sql;
  expect(sql).toContain("UNIQUE (user_id, week_start_date, day_of_week, meal_type)");
});
