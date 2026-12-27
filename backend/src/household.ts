import crypto from "node:crypto";
import { db } from "./db.js";
import { recipeBytes, recipeCap, storageBytesCap, storedRecipeBytes } from "./services/recipeLimits.js";
import { shortened } from "./services/textLimits.js";
import { recipeVersion } from "./services/version.js";
import { DISPLAY_NAME_MAX, plainName } from "./session.js";
import type { RecipeIngredientRow, RecipeRow } from "./types.js";
import { say } from "./messages.js";

// Who shares what. A household's rows are stored under one user's id, its owner
// (see schema.sql); everyone in it reads and writes those. A person's "home" is
// the household made for them, the one they own: joining another leaves it and
// everything in it untouched, and leaving brings them back to it.

const INVITE_DAYS = 7;
const MAX_OPEN_INVITES = 5;
const MAX_MEMBERS = 10;

/** A refusal to show the person; `details` go into the answer beside the message. */
export class HouseholdError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface Membership {
  id: number;
  ownerId: number;
  members: number;
}

const now = () => new Date().toISOString();
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/** The household made for this person, made now if they have none. */
function homeOf(userId: number): number {
  db.prepare("INSERT INTO household (owner_id) VALUES (?) ON CONFLICT (owner_id) DO NOTHING").run(userId);
  return db.prepare("SELECT id FROM household WHERE owner_id = ?").pluck().get(userId) as number;
}

/** The household this person is in. Everyone is in one: a new user's is made here. */
function householdOf(userId: number): Membership {
  const find = db.prepare(
    `SELECT h.id, h.owner_id AS ownerId,
            (SELECT COUNT(*) FROM household_member WHERE household_id = h.id) AS members
     FROM household_member m JOIN household h ON h.id = m.household_id WHERE m.user_id = ?`,
  );
  const found = find.get(userId) as Membership | undefined;
  if (found) return found;
  // The account can be deleted while a slow request of its own, such as a picture, is read.
  if (!db.prepare("SELECT 1 FROM user WHERE id = ?").get(userId)) throw new HouseholdError(401, say("Unauthorized"));
  db.transaction(() => {
    db.prepare("INSERT INTO household_member (user_id, household_id) VALUES (?, ?)").run(userId, homeOf(userId));
  })();
  return find.get(userId) as Membership;
}

/** Stays the same when the owner leaves and the rows move to a stand-in. */
export const householdIdOf = (userId: number): number => householdOf(userId).id;

/** The user id that the rows of this person's household are stored under. */
export const dataOwnerOf = (userId: number): number => householdOf(userId).ownerId;

const isAloneAtHome = (mine: Membership, userId: number) => mine.ownerId === userId && mine.members === 1;

/**
 * Removes the households nobody is in any more, and everything in them. Not a
 * home whose person is elsewhere: that one still has them as its owner.
 */
export function removeEmptyHouseholds(): void {
  db.prepare(
    `DELETE FROM user WHERE provider = 'household' AND id NOT IN
       (SELECT h.owner_id FROM household h JOIN household_member m ON m.household_id = h.id)`,
  ).run();
}

/** Deletes a person and what is theirs. What they share stays with the others. */
export function deleteAccount(userId: number): void {
  db.transaction(() => {
    db.prepare("DELETE FROM user WHERE id = ?").run(userId); // see household_outlives_account in schema.sql
    removeEmptyHouseholds();
  })();
}

const shownName = shortened("u.display_name", DISPLAY_NAME_MAX);

interface Member {
  name: string;
  provider: string;
  joinedAt: string;
  you: boolean;
}

function membersOf(householdId: number, userId: number): Member[] {
  const rows = db
    .prepare(
      `SELECT ${shownName} AS name, u.provider, m.joined_at AS joinedAt, u.id = ? AS you
       FROM household_member m JOIN user u ON u.id = m.user_id
       WHERE m.household_id = ? ORDER BY m.joined_at, u.id`,
    )
    .all(userId, householdId) as (Omit<Member, "you"> & { you: number })[];
  return rows.map((row) => ({ ...row, name: plainName(row.name), you: row.you === 1 }));
}

export function describeHousehold(userId: number) {
  const mine = householdOf(userId);
  const invites = db
    .prepare(
      `SELECT i.id, ${shownName} AS createdBy, i.created_at AS createdAt, i.expires_at AS expiresAt
       FROM household_invite i JOIN user u ON u.id = i.created_by
       WHERE i.household_id = ? AND i.expires_at > ? ORDER BY i.id`,
    )
    .all(mine.id, now()) as { id: number; createdBy: string; createdAt: string; expiresAt: string }[];
  return { members: membersOf(mine.id, userId), invites: invites.map((i) => ({ ...i, createdBy: plainName(i.createdBy) })), canLeave: !isAloneAtHome(mine, userId) };
}

// ---- invitations ----

/** A link for one person. Only its hash is stored, so it can't be shown again. */
export function createInvite(userId: number): { id: number; token: string; expiresAt: string } {
  return db.transaction(() => {
    const mine = householdOf(userId);
    if (mine.members >= MAX_MEMBERS) throw new HouseholdError(409, say("This household is full."));
    db.prepare("DELETE FROM household_invite WHERE expires_at <= ?").run(now());
    const open = db.prepare("SELECT COUNT(*) FROM household_invite WHERE household_id = ?").pluck().get(mine.id) as number;
    if (open >= MAX_OPEN_INVITES) {
      throw new HouseholdError(409, say("There are too many open invitations. Take one back first."));
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const { lastInsertRowid } = db
      .prepare("INSERT INTO household_invite (household_id, created_by, token, expires_at) VALUES (?, ?, ?, ?)")
      .run(mine.id, userId, hashToken(token), expiresAt);
    return { id: Number(lastInsertRowid), token, expiresAt };
  })();
}

/** False when the person's household has no such invitation. */
export function revokeInvite(userId: number, inviteId: number): boolean {
  const { id } = householdOf(userId);
  return db.prepare("DELETE FROM household_invite WHERE id = ? AND household_id = ?").run(inviteId, id).changes > 0;
}

interface Invite {
  id: number;
  householdId: number;
  ownerId: number;
  expiresAt: string;
  name: string;
  provider: string;
}

function openInvite(token: string): Invite {
  const invite = db
    .prepare(
      `SELECT i.id, i.household_id AS householdId, h.owner_id AS ownerId, i.expires_at AS expiresAt,
              ${shownName} AS name, u.provider
       FROM household_invite i
       JOIN household h ON h.id = i.household_id
       JOIN user u ON u.id = i.created_by
       WHERE i.token = ? AND i.expires_at > ?`,
    )
    .get(hashToken(token), now()) as Invite | undefined;
  // One answer for every reason, so a guess tells nothing.
  if (!invite) throw new HouseholdError(404, say("This invitation is no longer valid. Ask for a new link."));
  return { ...invite, name: plainName(invite.name) };
}

/** What someone sees before they decide to join. */
export function describeInvite(userId: number, token: string) {
  const invite = openInvite(token);
  return {
    invitedBy: { name: invite.name, provider: invite.provider },
    members: membersOf(invite.householdId, userId).map((member) => member.name),
    recipeCount: db.prepare("SELECT COUNT(*) FROM recipe WHERE user_id = ?").pluck().get(invite.ownerId) as number,
    expiresAt: invite.expiresAt,
    alreadyMember: invite.householdId === householdOf(userId).id,
  };
}

// ---- copying recipes ----

// Read from the database, so a column added later is copied too.
const copiedColumns = (table: string, except: string[]) =>
  (db.prepare("SELECT name FROM pragma_table_info(?)").pluck().all(table) as string[])
    .filter((name) => !except.includes(name))
    .join(", ");

function measureRecipe(id: number): { version: string; bytes: number } {
  const recipe = db.prepare("SELECT * FROM recipe WHERE id = ?").get(id) as RecipeRow;
  const ingredients = db
    .prepare("SELECT * FROM recipe_ingredient WHERE recipe_id = ? ORDER BY position")
    .all(id) as RecipeIngredientRow[];
  return {
    version: recipeVersion({ ...recipe, ingredients }),
    bytes: recipeBytes({
      title: recipe.title,
      instructions: recipe.instructions,
      sourceUrl: recipe.source_url,
      sourceSite: recipe.source_site,
      ingredients: ingredients.map((ing) => ({ name: ing.name, rawText: ing.raw_text, unit: ing.unit })),
    }),
  };
}

/**
 * Copies the recipes `to` doesn't have yet, newest first, within the limits that
 * hold for adding one. Without them, joining and leaving over and over would
 * be a way around those.
 */
function copyRecipes(from: number, to: number): { copied: number; doesNotFit: number } {
  const idsOf = db.prepare("SELECT id FROM recipe WHERE user_id = ? ORDER BY created_at DESC, id DESC").pluck();
  const present = idsOf.all(to) as number[];
  const known = new Map(present.map((id) => [measureRecipe(id).version, id]));
  const recipeColumns = copiedColumns("recipe", ["id", "user_id"]);
  const lineColumns = copiedColumns("recipe_ingredient", ["id", "recipe_id"]);
  const copyRecipe = db.prepare(
    `INSERT INTO recipe (user_id, ${recipeColumns}) SELECT ?, ${recipeColumns} FROM recipe WHERE id = ?`,
  );
  const copyLines = db.prepare(
    `INSERT INTO recipe_ingredient (recipe_id, ${lineColumns})
     SELECT ?, ${lineColumns} FROM recipe_ingredient WHERE recipe_id = ? ORDER BY id`,
  );
  const photoColumns = copiedColumns("recipe_photo", ["recipe_id"]);
  const copyPhoto = db.prepare(
    `INSERT OR IGNORE INTO recipe_photo (recipe_id, ${photoColumns}) SELECT ?, ${photoColumns} FROM recipe_photo WHERE recipe_id = ?`,
  );
  let places = recipeCap() - present.length;
  let bytesLeft = storageBytesCap() - storedRecipeBytes(to);
  let copied = 0;
  let doesNotFit = 0;
  for (const id of idsOf.all(from) as number[]) {
    const { version, bytes } = measureRecipe(id);
    const same = known.get(version);
    if (same !== undefined) {
      copyPhoto.run(same, id); // unless theirs has one
      continue;
    }
    if (places <= 0 || bytes > bytesLeft) {
      doesNotFit += 1;
      continue;
    }
    const copy = Number(copyRecipe.run(to, id).lastInsertRowid);
    known.set(version, copy);
    copyLines.run(copy, id);
    copyPhoto.run(copy, id); // the same file, so it takes no room on the disk
    places -= 1;
    bytesLeft -= bytes;
    copied += 1;
  }
  return { copied, doesNotFit };
}

// ---- joining and leaving ----

function moveTo(userId: number, householdId: number): void {
  // An open link from this person must not outlast their place in the household.
  db.prepare("DELETE FROM household_invite WHERE created_by = ?").run(userId);
  db.prepare("UPDATE household_member SET household_id = ?, joined_at = ? WHERE user_id = ?").run(householdId, now(), userId);
}

/** Uses up the invitation. Throws, with nothing changed, when that isn't possible. */
export function joinHousehold(userId: number, token: string, bringRecipes: boolean): { recipesCopied: number } {
  return db.transaction(() => {
    const invite = openInvite(token);
    const mine = householdOf(userId);
    if (invite.householdId === mine.id) throw new HouseholdError(409, say("You are already in this household."));
    if (!isAloneAtHome(mine, userId)) {
      throw new HouseholdError(409, say("You already share a household. Leave it first, then open the link again."));
    }
    const { members } = db
      .prepare("SELECT COUNT(*) AS members FROM household_member WHERE household_id = ?")
      .get(invite.householdId) as { members: number };
    if (members >= MAX_MEMBERS) throw new HouseholdError(409, say("This household is full."));

    const { copied, doesNotFit } = bringRecipes ? copyRecipes(userId, invite.ownerId) : { copied: 0, doesNotFit: 0 };
    if (doesNotFit > 0) {
      throw new HouseholdError(409, say("The shared household has no room for all your recipes."), { doesNotFit });
    }
    db.prepare("DELETE FROM household_invite WHERE id = ?").run(invite.id);
    moveTo(userId, invite.householdId);
    return { recipesCopied: copied };
  })();
}

/** Back to the person's own household, with a copy of the shared recipes. */
export function leaveHousehold(
  userId: number,
  leaveBehind: boolean,
): { recipesCopied: number; recipesLeftBehind: number } {
  return db.transaction(() => {
    const shared = householdOf(userId);
    if (isAloneAtHome(shared, userId)) throw new HouseholdError(409, say("There is nobody else in your household."));
    let { ownerId } = shared;
    if (ownerId === userId) {
      // Theirs from the start: it stays with the others, under a stand-in.
      ownerId = Number(
        db
          .prepare("INSERT INTO user (provider, provider_subject, display_name) VALUES ('household', ?, '')")
          .run(String(shared.id)).lastInsertRowid,
      );
      db.prepare("UPDATE household SET owner_id = ? WHERE id = ?").run(ownerId, shared.id); // moves the rows
    }
    const { copied, doesNotFit } = copyRecipes(ownerId, userId);
    if (doesNotFit > 0 && !leaveBehind) {
      throw new HouseholdError(409, say("Your own household has no room for all the recipes."), { doesNotFit });
    }
    moveTo(userId, homeOf(userId));
    removeEmptyHouseholds();
    return { recipesCopied: copied, recipesLeftBehind: doesNotFit };
  })();
}
