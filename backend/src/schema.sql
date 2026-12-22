-- SQLite schema for the household dinner planner.
--
-- User and session tables for social login (Google, GitHub). When no provider
-- is configured nothing writes to them and the app behaves exactly as before. See README for the new auth configuration.

CREATE TABLE IF NOT EXISTS recipe (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    -- The user who owns the recipe, or NULL for the household's (see owner.ts).
    -- migrate.ts adds this column to a database that predates it.
    user_id         INTEGER REFERENCES user(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_recipe_ingredient_recipe_id
    ON recipe_ingredient(recipe_id);

-- One row per (week, day, meal_type). week_start_date is the Monday of that
-- week, stored as an ISO date (YYYY-MM-DD). Either recipe_id is set (a
-- planned recipe, optionally scaled via servings_override) or note is set
-- (free text like "leftovers" / "eating out") - not both required, but at
-- least one should be present for the slot to mean anything.
CREATE TABLE IF NOT EXISTS meal_plan_entry (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    week_start_date     TEXT NOT NULL,
    day_of_week         INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0=Mon ... 6=Sun
    meal_type           TEXT NOT NULL DEFAULT 'dinner',
    recipe_id           INTEGER REFERENCES recipe(id) ON DELETE SET NULL,
    servings_override   REAL,
    note                TEXT,
    UNIQUE (week_start_date, day_of_week, meal_type)
);

CREATE INDEX IF NOT EXISTS idx_meal_plan_entry_week
    ON meal_plan_entry(week_start_date);

-- One row per ingredient the household already has at home.  The name is
-- the normalised ingredient name (lowercase, singularised, see
-- ingredientParser.normalizeIngredientName) so it matches across weeks
-- and regardless of how different recipes spell it.
CREATE TABLE IF NOT EXISTS pantry_have (
    name    TEXT PRIMARY KEY,
    have    INTEGER NOT NULL DEFAULT 1    -- 1 = "have it", 0 = removed (row kept so we don't lose the toggle)
);

-- A signed-in user's own meal plan and pantry marks. The two tables above hold
-- the household's: used when login is off, and by the API_TOKEN bearer. They are
-- separate because each needs its own unique key, and the version before
-- per-user data must keep working on the ones above after a rollback.
CREATE TABLE IF NOT EXISTS user_meal_plan_entry (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id             INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    week_start_date     TEXT NOT NULL,
    day_of_week         INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    meal_type           TEXT NOT NULL DEFAULT 'dinner',
    recipe_id           INTEGER REFERENCES recipe(id) ON DELETE SET NULL,
    servings_override   REAL,
    note                TEXT,
    UNIQUE (user_id, week_start_date, day_of_week, meal_type)
);

CREATE TABLE IF NOT EXISTS user_pantry_have (
    user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    name    TEXT NOT NULL,
    have    INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, name)
);

-- Has a row once the household's data has been handed to the user named by
-- CLAIM_LEGACY_DATA_FOR, so that it happens only once.
CREATE TABLE IF NOT EXISTS legacy_claim (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    claimed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Social login: one row per authenticated user. provider identifies the
-- OAuth2/OIDC provider (google, github). provider_subject is the stable
-- user identifier from that provider (the sub claim for OIDC, or the
-- numeric id for GitHub). display_name is the human-readable name shown
-- in the UI. Email is deliberately not stored.
CREATE TABLE IF NOT EXISTS user (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    provider          TEXT NOT NULL,
    provider_subject  TEXT NOT NULL,
    display_name      TEXT NOT NULL,
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (provider, provider_subject)
);

-- One row per active server-side session. token is the SHA-256 of the random
-- token in the browser's httpOnly Secure SameSite=Lax cookie, never the token
-- itself. Sign-out deletes the row; expired rows go on lookup, sign-in and start.
CREATE TABLE IF NOT EXISTS session (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    token       TEXT NOT NULL UNIQUE,
    expires_at  TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
