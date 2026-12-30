import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
// What deploy/backup.sh runs with `node -e` in the backend's container.
const PROGRAM = /^read -r -d '' PROGRAM <<'PROGRAM'.*\n([\s\S]*?)\nPROGRAM$/m.exec(fs.readFileSync(path.join(ROOT, "deploy/backup.sh"), "utf8"))![1];

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a backup gets done while the app writes all the time", async () => {
  const file = path.join(dir, "live.sqlite3");
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.exec(fs.readFileSync(path.join(ROOT, "backend/src/schema.sql"), "utf8"));
  db.exec("CREATE TABLE filler (x BLOB); CREATE TABLE written (n INTEGER)");
  // Many times what one step copied by default (100 pages).
  for (let i = 0; i < 40; i++) db.prepare("INSERT INTO filler VALUES (randomblob(1000000))").run();

  let n = 0;
  const write = db.prepare("INSERT INTO written VALUES (?)");
  const writing = setInterval(() => write.run(n++), 5);
  const child = spawn(process.execPath, ["-e", PROGRAM, "backup", file], { cwd: path.join(ROOT, "backend"), stdio: ["ignore", "pipe", "pipe"] });
  const tooLong = setTimeout(() => child.kill("SIGKILL"), 15_000);
  try {
    const out: Buffer[] = [];
    let said = "";
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => (said += chunk));
    const code = await new Promise((done) => child.on("close", done));
    expect(said).toMatch(/^sha256=[0-9a-f]{64}\n$/);
    expect(code).toBe(0);
    expect(n).toBeGreaterThan(5);

    const saved = path.join(dir, "saved.sqlite3");
    fs.writeFileSync(saved, Buffer.concat(out));
    const copy = new Database(saved, { readonly: true });
    expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(copy.prepare("SELECT count(*) FROM filler").pluck().get()).toBe(40);
    copy.close();
  } finally {
    clearTimeout(tooLong);
    clearInterval(writing);
    db.close();
  }
}, 30_000);

describe("what a nightly run deletes", () => {
  const DB = "dinner-planner.sqlite3";
  const HOUR = 3600_000;
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * HOUR).toISOString();
  const name = (hoursAgo: number) => `${DB}.${at(hoursAgo).slice(0, 19).replaceAll(":", "")}.bak`;
  const days = (n: number) => n * 24;
  // Stands in for docker: a backup is "copy", and `inspect` says what BACKEND holds.
  const DOCKER = `#!/usr/bin/env bash
case " $* " in
  *" run "*) printf copy; echo "sha256=$(printf copy | sha256sum | cut -d' ' -f1)" >&2 ;;
  *" ps "*) echo some-id ;;
  *" inspect "*) [ -n "$BACKEND" ] && echo "$BACKEND" ;;
esac`;

  /** Runs a backup with these copies already there; gives back which of the update copies are left. */
  function nightly({ nightlies = 14, updates, backend }: { nightlies?: number; updates: number[]; backend: string }) {
    const backups = path.join(dir, "backups");
    fs.mkdirSync(path.join(backups, "updates"), { recursive: true });
    for (let i = 1; i <= nightlies; i++) fs.writeFileSync(path.join(backups, name(days(i))), "");
    const planted = updates.map((hours) => [hours, path.join(backups, "updates", name(hours))] as const);
    for (const [, file] of planted) fs.writeFileSync(file, "");
    fs.writeFileSync(path.join(backups, "updates", `${DB}.before-the-big-one.bak`), "");
    fs.writeFileSync(path.join(dir, "docker"), DOCKER, { mode: 0o755 });
    const ran = spawnSync("bash", [path.join(ROOT, "deploy/backup.sh")], {
      env: { PATH: `${dir}:${process.env.PATH}`, BACKUP_DIR: backups, BACKEND: backend },
      encoding: "utf8",
    });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(fs.existsSync(path.join(backups, "updates", `${DB}.before-the-big-one.bak`))).toBe(true);
    return planted.filter(([, file]) => fs.existsSync(file)).map(([hours]) => hours);
  }
  // Thirteen of the nightly copies planted stay, so the oldest one kept is 13 days old.
  const healthy = (hours: number) => `${at(hours)} ${at(hours)} healthy`;

  test("copies from before updates go when they are older than the nightly ones", () => {
    expect(nightly({ updates: [days(40), days(20), days(12), days(2)], backend: healthy(days(2) - 1) })).toEqual([days(12), days(2)]);
  });

  test("the newest goes too, once the app has run healthy for a day since", () => {
    expect(nightly({ updates: [days(40), days(20)], backend: healthy(days(20) - 1) })).toEqual([]);
  });

  test.each([
    ["is not healthy", `${at(days(19))} ${at(days(19))} unhealthy`],
    ["was restarted within a day", `${at(days(19))} ${at(5)} healthy`],
    ["is still the one from before the update", healthy(days(30))],
    ["can't be asked", ""],
  ])("the newest stays when the app %s", (_, backend) => {
    expect(nightly({ updates: [days(40), days(20)], backend })).toEqual([days(20)]);
  });

  test("nothing goes while there are few nightly copies", () => {
    expect(nightly({ nightlies: 5, updates: [days(40), days(20)], backend: healthy(days(19)) })).toEqual([days(40), days(20)]);
  });

  /** Runs a backup in a folder with these files, each last written to so many hours ago; gives back those left. */
  function run(files: Record<string, number>, env = {}) {
    const backups = path.join(dir, "backups");
    fs.mkdirSync(backups);
    for (const [file, hours] of Object.entries(files)) {
      fs.writeFileSync(path.join(backups, file), "");
      const then = new Date(Date.now() - hours * HOUR);
      fs.utimesSync(path.join(backups, file), then, then);
    }
    fs.writeFileSync(path.join(dir, "docker"), DOCKER, { mode: 0o755 });
    const ran = spawnSync("bash", [path.join(ROOT, "deploy/backup.sh")], { env: { PATH: `${dir}:${process.env.PATH}`, BACKUP_DIR: backups, ...env }, encoding: "utf8" });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(fs.existsSync(ran.stdout.trim())).toBe(true);
    return Object.keys(files).filter((file) => fs.existsSync(path.join(backups, file)));
  }
  const on = (daysAgo: number, time: string) => `${DB}.${at(days(daysAgo)).slice(0, 10)}T${time}.bak`;
  const all = (files: string[]) => Object.fromEntries(files.map((file) => [file, 0]));

  test("many copies made in one day count as one, and don't push out the older days", () => {
    const byHand = Array.from({ length: 20 }, (_, i) => on(1, `1200${String(i).padStart(2, "0")}`));
    const nightlies = Array.from({ length: 12 }, (_, i) => on(i + 2, "020000"));
    const restore = `${DB}.pre-restore-${at(days(13)).slice(0, 10)}T030000-77.bak`;
    // Thirteen days and today's.
    expect(run(all([...byHand, ...nightlies, restore]))).toHaveLength(33);
  });

  test("a day that goes takes all its copies along, and what a restore saved before the oldest left", () => {
    const kept = [on(1, "020000"), on(2, "020000"), on(2, "120000")];
    const restores = [`${DB}.pre-restore-${on(3, "230000").slice(DB.length + 1, -4)}-77.bak`, `${DB}.pre-restore-${on(2, "030000").slice(DB.length + 1, -4)}-77.bak`];
    expect(run(all([...kept, on(3, "020000"), on(3, "120000"), ...restores]), { KEEP: "3" })).toEqual([...kept, restores[1]]);
  });

  test("a half copy from a killed run goes a day later, and nothing else does", () => {
    const old = `${name(30)}.partial.123`;
    const restore = `${DB}.pre-restore-${name(30).slice(DB.length + 1, -4)}-55.bak.partial.55`;
    const stay = { [`${name(2)}.partial.124`]: 2, [`${name(30)}.partial.mine`]: 30, [`${DB}.before-upgrade.bak.partial.9`]: 30, [`other.${name(30)}.partial.5`]: 30 };
    expect(run({ [old]: 30, [`${old}.log`]: 30, [restore]: 30, ...stay })).toEqual(Object.keys(stay));
  });
});
