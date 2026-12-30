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
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- For a recipe from a file of recipes: a hash of it as it was in the file, so
    -- that importing the file again finds it, also after an edit. NULL otherwise.
    -- Not unique: leaving a household can put two versions of one side by side.
    -- migrate.ts adds this column to a database that predates it.
    import_key      TEXT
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

-- Households. Everyone is in exactly one, made silently (see household.ts).
--
-- What a household has (recipes, plan, pantry) is not stored under the
-- household's id but under one user's, owner_id: at first the person it was made
-- for, whose rows are already where they belong. So nothing had to move, and the
-- version before households still finds everything after a rollback. When that
-- person leaves or deletes their account, the rows move to a stand-in: a user
-- row with provider 'household', which nobody can sign in as.
CREATE TABLE IF NOT EXISTS household (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL UNIQUE REFERENCES user(id) ON DELETE CASCADE,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- user_id is the key, so nobody can be in two. Someone who joined another
-- household keeps their own row in the table above, without members, and with it
-- everything they had.
CREATE TABLE IF NOT EXISTS household_member (
    user_id       INTEGER PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    household_id  INTEGER NOT NULL REFERENCES household(id) ON DELETE CASCADE,
    joined_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_household_member_household
    ON household_member(household_id);

-- Open invitations. token is the SHA-256 of the one in the link. Using or
-- revoking one deletes the row.
CREATE TABLE IF NOT EXISTS household_invite (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    household_id  INTEGER NOT NULL REFERENCES household(id) ON DELETE CASCADE,
    created_by    INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    token         TEXT NOT NULL UNIQUE,
    expires_at    TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_household_invite_household
    ON household_invite(household_id);

-- Recipe pictures, in the database so that a backup of it is a backup of them, and
-- deleting a recipe deletes its picture. Each file is stored once, however many
-- households have a copy of the recipe; the last recipe to go takes it along.
-- small comes before large: SQLite reads through a long value to reach the next.
CREATE TABLE IF NOT EXISTS photo (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    hash    TEXT NOT NULL UNIQUE,           -- of large; part of the address
    width   INTEGER NOT NULL,               -- of large
    height  INTEGER NOT NULL,
    bytes   INTEGER NOT NULL,               -- small and large together
    small   BLOB NOT NULL,
    large   BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS recipe_photo (
    recipe_id   INTEGER PRIMARY KEY REFERENCES recipe(id) ON DELETE CASCADE,
    photo_id    INTEGER NOT NULL REFERENCES photo(id),
    crop        TEXT,                       -- "x,y,radius" of the part to show round; NULL: the middle
    credit      TEXT                        -- {"site","url"} as JSON, for a picture that isn't a member's own
);

CREATE INDEX IF NOT EXISTS idx_recipe_photo_photo ON recipe_photo(photo_id);

-- The painted picture of a dish, made from its photo (see dishes.ts). Shared like the
-- photo, and gone with it. A photo with no row here is waiting for its picture.
CREATE TABLE IF NOT EXISTS dish (
    photo_id    INTEGER NOT NULL REFERENCES photo(id) ON DELETE CASCADE,
    crop        TEXT NOT NULL,              -- as in recipe_photo; '' for NULL
    hash        TEXT,                       -- of file; part of the address
    bytes       INTEGER NOT NULL,
    file        BLOB,                       -- NULL: it couldn't be made
    style       INTEGER NOT NULL DEFAULT 1, -- DISH_STYLE when made; 0: painting it again failed
    PRIMARY KEY (photo_id, crop)
);

CREATE TRIGGER IF NOT EXISTS photo_goes_with_its_last_recipe
AFTER DELETE ON recipe_photo
WHEN NOT EXISTS (SELECT 1 FROM recipe_photo WHERE photo_id = OLD.photo_id)
BEGIN
    DELETE FROM photo WHERE id = OLD.photo_id;
END;

-- Triggers rather than code, so that they also hold while the version before
-- households runs after a rollback: there, too, deleting an account must not
-- take the recipes of the others in the household with it.
CREATE TRIGGER IF NOT EXISTS household_rows_follow_owner
AFTER UPDATE OF owner_id ON household WHEN OLD.owner_id <> NEW.owner_id
BEGIN
    UPDATE recipe SET user_id = NEW.owner_id WHERE user_id = OLD.owner_id;
    UPDATE user_meal_plan_entry SET user_id = NEW.owner_id WHERE user_id = OLD.owner_id;
    UPDATE user_pantry_have SET user_id = NEW.owner_id WHERE user_id = OLD.owner_id;
END;

CREATE TRIGGER IF NOT EXISTS household_outlives_account
BEFORE DELETE ON user WHEN EXISTS (
    SELECT 1 FROM household h JOIN household_member m ON m.household_id = h.id
    WHERE h.owner_id = OLD.id AND m.user_id <> OLD.id
)
BEGIN
    INSERT INTO user (provider, provider_subject, display_name)
        SELECT 'household', CAST(id AS TEXT), '' FROM household WHERE owner_id = OLD.id;
    UPDATE household SET owner_id = last_insert_rowid() WHERE owner_id = OLD.id;
END;

-- The shared shopping list: what is ticked, and what people wrote on it themselves,
-- per household and week. user_id is the household's owner, as in the tables above,
-- or NULL for the data that belongs to no user.
--
-- `at` is when the person tapped (milliseconds), and the newest tap wins. That is
-- why a tick that was taken back, or an item that was removed, keeps its row: a phone
-- that was offline may still send something older. A removed item keeps no text. Rows
-- go eight weeks after their week (see services/shoppingState.ts).
CREATE TABLE IF NOT EXISTS shopping_tick (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER REFERENCES user(id) ON DELETE CASCADE,
    week_start_date TEXT NOT NULL,
    key             TEXT NOT NULL,          -- the app's own name for a row of the list
    ticked          INTEGER NOT NULL,
    bought          TEXT,                   -- JSON: the amounts it had when it was ticked
    at              INTEGER NOT NULL,
    about           TEXT                    -- JSON: its name on the list, and the dishes it was for
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_shopping_tick_key
    ON shopping_tick(IFNULL(user_id, 0), week_start_date, key);

CREATE TABLE IF NOT EXISTS shopping_item (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER REFERENCES user(id) ON DELETE CASCADE,
    week_start_date TEXT NOT NULL,
    item_id         TEXT NOT NULL,          -- made by the app, so that sending twice adds once
    text            TEXT NOT NULL,
    ticked          INTEGER NOT NULL,
    removed         INTEGER NOT NULL DEFAULT 0,
    at              INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_shopping_item_id
    ON shopping_item(IFNULL(user_id, 0), week_start_date, item_id);

-- Beside household_rows_follow_owner, which a database from before this already has.
CREATE TRIGGER IF NOT EXISTS shopping_rows_follow_owner
AFTER UPDATE OF owner_id ON household WHEN OLD.owner_id <> NEW.owner_id
BEGIN
    UPDATE shopping_tick SET user_id = NEW.owner_id WHERE user_id = OLD.owner_id;
    UPDATE shopping_item SET user_id = NEW.owner_id WHERE user_id = OLD.owner_id;
END;
