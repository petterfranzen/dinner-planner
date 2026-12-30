import type { Database } from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql");

/**
 * Brings a new or existing database up to schema.sql. Runs on every start, in
 * one transaction: a crash leaves the old schema, and the next start redoes it.
 *
 * Keep it additive (new tables, new nullable columns). A rollback runs the
 * previous version on the migrated file, so no table, column or unique key it
 * uses may change; see "Per-user data" in the README.
 */
export function migrate(database: Database): void {
  const schema = fs.readFileSync(schemaPath, "utf-8");
  const run = database.transaction(() => {
    database.exec(schema);
    // CREATE TABLE IF NOT EXISTS doesn't add a column to a table that exists.
    const columns = database.pragma("table_info(recipe)") as { name: string }[];
    if (!columns.some((column) => column.name === "user_id")) {
      database.exec("ALTER TABLE recipe ADD COLUMN user_id INTEGER REFERENCES user(id) ON DELETE CASCADE");
    }
    if (!columns.some((column) => column.name === "import_key")) {
      database.exec("ALTER TABLE recipe ADD COLUMN import_key TEXT");
    }
    const photoColumns = database.pragma("table_info(recipe_photo)") as { name: string }[];
    if (!photoColumns.some((column) => column.name === "crop")) {
      database.exec("ALTER TABLE recipe_photo ADD COLUMN crop TEXT");
    }
    if (!photoColumns.some((column) => column.name === "credit")) {
      database.exec("ALTER TABLE recipe_photo ADD COLUMN credit TEXT");
    }
    const dishColumns = database.pragma("table_info(dish)") as { name: string }[];
    if (!dishColumns.some((column) => column.name === "style")) {
      database.exec("ALTER TABLE dish ADD COLUMN style INTEGER NOT NULL DEFAULT 1");
    }
    const tickColumns = database.pragma("table_info(shopping_tick)") as { name: string }[];
    if (!tickColumns.some((column) => column.name === "about")) {
      database.exec("ALTER TABLE shopping_tick ADD COLUMN about TEXT");
    }
    database.exec("CREATE INDEX IF NOT EXISTS idx_recipe_user_id ON recipe(user_id)");
  });
  run.immediate();
}
