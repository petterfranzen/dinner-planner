import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, test } from "@jest/globals";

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
