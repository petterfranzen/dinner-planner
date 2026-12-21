import Database from "better-sqlite3";
import type { Database as SqliteDb } from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Data directory is mounted as a volume in docker-compose so the SQLite
// file survives container restarts/rebuilds. Overridable for tests.
const dataDir = process.env.DATA_DIR ?? path.join(__dirname, "..", "data");
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, "dinner-planner.sqlite3");
export const db = new Database(dbPath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

const schemaPath = path.join(__dirname, "schema.sql");
const schema = fs.readFileSync(schemaPath, "utf-8");
db.exec(schema);

// ---- additive migrations ----
//
// schema.sql is a set of CREATE ... IF NOT EXISTS statements, so it brings a
// fresh database up to date but does nothing for a table that already exists.
// The two changes below add per-user ownership to a database that predates it,
// and each is guarded by the shape it produces, so running them on every start
// is a no-op once applied.

/** True when `table` already has a column named `column`. */
function hasColumn(database: SqliteDb, table: string, column: string): boolean {
  const columns = database.pragma(`table_info(${table})`) as { name: string }[];
  return columns.some((c) => c.name === column);
}

/** Adds the nullable user_id column to a table whose schema hasn't got it. */
function addUserColumn(database: SqliteDb, table: string): void {
  if (hasColumn(database, table, "user_id")) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN user_id INTEGER REFERENCES user(id) ON DELETE CASCADE`);
}

/**
 * Rebuilds meal_plan_entry with user_id in the unique key, copying every row
 * over with a NULL owner. Its slot uniqueness was (week, day, meal); per-user
 * data needs (user_id, week, day, meal) or two people cannot plan the same
 * evening. SQLite cannot alter a constraint in place, so the table is rebuilt.
 */
function rebuildMealPlanEntry(database: SqliteDb): void {
  if (hasColumn(database, "meal_plan_entry", "user_id")) return;
  database.exec(`
    CREATE TABLE meal_plan_entry_new (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id           INTEGER REFERENCES user(id) ON DELETE CASCADE,
      week_start_date   TEXT NOT NULL,
      day_of_week       INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      meal_type         TEXT NOT NULL DEFAULT 'dinner',
      recipe_id         INTEGER REFERENCES recipe(id) ON DELETE SET NULL,
      servings_override REAL,
      note              TEXT,
      UNIQUE (user_id, week_start_date, day_of_week, meal_type)
    );
    INSERT INTO meal_plan_entry_new (id, user_id, week_start_date, day_of_week, meal_type, recipe_id, servings_override, note)
      SELECT id, NULL, week_start_date, day_of_week, meal_type, recipe_id, servings_override, note FROM meal_plan_entry;
    DROP TABLE meal_plan_entry;
    ALTER TABLE meal_plan_entry_new RENAME TO meal_plan_entry;
  `);
}

/**
 * Copies the legacy pantry into pantry_have_user once, with a NULL owner.
 * Guarded by PRAGMA user_version so the copy doesn't run again on the next
 * start (which would resurrect rows for a user who has since claimed them).
 */
function copyLegacyPantry(database: SqliteDb): void {
  if ((database.pragma("user_version", { simple: true }) as number) >= 1) return;
  database.exec(
    `INSERT OR IGNORE INTO pantry_have_user (user_id, name, have) SELECT NULL, name, have FROM pantry_have`,
  );
  database.pragma("user_version = 1");
}

function migrate(database: SqliteDb): void {
  addUserColumn(database, "recipe");
  rebuildMealPlanEntry(database);
  database.exec("CREATE INDEX IF NOT EXISTS idx_recipe_user_id ON recipe(user_id)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_meal_plan_entry_week ON meal_plan_entry(week_start_date)");
  copyLegacyPantry(database);
}

migrate(db);
