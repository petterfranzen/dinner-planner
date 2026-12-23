#!/usr/bin/env node
/**
 * What one signed-in user's recipes cost the backend in memory.
 *
 * Seeds a single user with the maximum number of recipes, each carrying a
 * megabyte of instructions (what the size rules and the storage cap now refuse,
 * but grandfathered or attacker-written rows can still hold), boots the built
 * server under a small heap, then asks for the recipe list, the shopping list
 * and ten single recipes at the same time.
 *
 * It also runs the list query as it was before the fix, in a child process with
 * the same heap cap, to show what the same data used to cost.
 *
 * RECIPES, INSTRUCTION_BYTES, HEAP_MB and PORT override the defaults.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const RECIPES = Number(process.env.RECIPES ?? 500);
const INSTRUCTION_BYTES = Number(process.env.INSTRUCTION_BYTES ?? 1024 * 1024);
const HEAP_MB = Number(process.env.HEAP_MB ?? 128);
const PORT = Number(process.env.PORT ?? 0); // 0 = pick a free port
const INGREDIENTS = 5;
const PLANNED = 21; // a week of breakfast, lunch and dinner
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-measure-"));
const dbPath = path.join(dataDir, "dinner-planner.sqlite3");
let base = "";
const token = crypto.randomBytes(32).toString("hex");
const cookie = `__Host-dp_sid=${token}`;

/** The Monday of the current week, as the API's ?week= expects it. */
function currentWeek() {
  const now = new Date();
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

function seed() {
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.prepare("INSERT INTO user (id, provider, provider_subject, display_name) VALUES (1, 'google', 'sub-1', 'Load Tester')").run();
  db.prepare("INSERT INTO session (user_id, token, expires_at) VALUES (1, ?, ?)").run(
    crypto.createHash("sha256").update(token).digest("hex"),
    new Date(Date.now() + 3600_000).toISOString(),
  );

  const instructions = "x".repeat(INSTRUCTION_BYTES);
  const recipe = db.prepare("INSERT INTO recipe (user_id, title, servings, instructions) VALUES (1, ?, 4, ?)");
  const ingredient = db.prepare(
    "INSERT INTO recipe_ingredient (recipe_id, position, raw_text, quantity, unit, name, category) VALUES (?, ?, ?, 1, 'tsk', ?, 'other')",
  );
  const meal = db.prepare(
    "INSERT INTO user_meal_plan_entry (user_id, week_start_date, day_of_week, meal_type, recipe_id) VALUES (1, ?, ?, ?, ?)",
  );

  const week = currentWeek();
  const ids = [];
  db.transaction(() => {
    for (let i = 0; i < RECIPES; i += 1) {
      ids.push(Number(recipe.run(`Recipe ${i}`, instructions).lastInsertRowid));
    }
    for (const id of ids) {
      for (let p = 0; p < INGREDIENTS; p += 1) ingredient.run(id, p, `1 tsk Salt ${p}`, `Salt ${p}`);
    }
    for (let n = 0; n < PLANNED; n += 1) {
      meal.run(week, n % 7, ["breakfast", "lunch", "dinner"][Math.floor(n / 7)], ids[n % ids.length]);
    }
  })();
  db.close();
  return week;
}

/** VmRSS and peak VmHWM for a pid, straight from the kernel. */
function memory(pid) {
  const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
  const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(status)?.[1] ?? 0) * 1024;
  return { rss: kb("VmRSS"), peak: kb("VmHWM") };
}

/** A port nothing else is using, so a leftover dev server can't answer for us. */
async function freePort() {
  if (PORT) return PORT;
  const probe = net.createServer();
  await new Promise((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address();
  await new Promise((done) => probe.close(done));
  return port;
}

async function waitForHealth(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error("the backend never came up");
}

async function timed(name, url) {
  const started = Date.now();
  const res = await fetch(`${base}${url}`, { headers: { cookie } });
  const body = await res.arrayBuffer();
  return { name, status: res.status, bytes: body.byteLength, ms: Date.now() - started };
}

/**
 * The list query as it was before this change - `instructions` for every recipe -
 * in a child process under the same heap cap.
 */
function beforeQuery() {
  const script = `const Database = require("better-sqlite3");
const db = new Database(process.env.DB_PATH, { readonly: true });
const rows = db.prepare("SELECT id, title, instructions FROM recipe WHERE user_id = 1").all();
let bytes = 0;
for (const row of rows) bytes += row.instructions.length;
console.log("before-query:" + JSON.stringify({ rows: rows.length, bytes, heap: process.memoryUsage().heapUsed }));`;
  const child = spawnSync(
    process.execPath,
    [`--max-old-space-size=${HEAP_MB}`, "-e", script],
    { cwd: backend, env: { ...process.env, DB_PATH: dbPath }, encoding: "utf8" },
  );
  const line = (child.stdout ?? "").split("\n").find((l) => l.startsWith("before-query:"));
  const error = (child.stderr ?? "").split("\n").find((l) => /heap|FATAL|Error/i.test(l));
  if (line) {
    const { rows, bytes, heap } = JSON.parse(line.slice("before-query:".length));
    console.log(`before the fix: the same query loaded ${rows} recipes, held ${mib(bytes)}, heap ${mib(heap)}`);
  } else {
    console.log(`before the fix: the same query died under the ${HEAP_MB} MiB cap (exit ${child.status}) ${error ?? ""}`);
  }
}

async function runAfter() {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB}`, "dist/index.js"], {
    cwd: backend,
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      PORT: String(port),
      PUBLIC_URL: `http://localhost:${port}/`,
      GOOGLE_CLIENT_ID: "measure",
      GOOGLE_CLIENT_SECRET: "measure",
      SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (chunk) => (log += chunk));
  server.stderr.on("data", (chunk) => (log += chunk));

  try {
    await waitForHealth();
    if (server.exitCode !== null) {
      throw new Error(`the backend exited with code ${server.exitCode}: ${log.trim().split("\n").slice(-4).join(" | ")}`);
    }
    const week = seed();
    const db = new Database(dbPath, { readonly: true });
    const ids = db.prepare("SELECT id FROM recipe WHERE user_id = 1 ORDER BY id LIMIT 10").all().map((r) => r.id);
    const storedBytes = db.prepare("SELECT SUM(LENGTH(instructions)) AS n FROM recipe WHERE user_id = 1").get().n;
    db.close();

    const idle = memory(server.pid);
    const started = Date.now();
    const results = await Promise.all([
      timed("list", "/api/recipes"),
      timed("shopping list", `/api/shopping-list?week=${week}`),
      ...ids.map((id) => timed(`recipe ${id}`, `/api/recipes/${id}`)),
    ]);
    const wallMs = Date.now() - started;
    const busy = memory(server.pid);

    console.log(`seed: 1 user, ${RECIPES} recipes x ${mib(INSTRUCTION_BYTES)} instructions = ${mib(storedBytes)} stored`);
    console.log(`server: node --max-old-space-size=${HEAP_MB}, ${INGREDIENTS} ingredients per recipe, ${PLANNED} planned meals`);
    console.log(`concurrent: list + shopping list + ${ids.length} recipes, all in ${wallMs} ms`);
    for (const r of results) console.log(`  ${String(r.status).padEnd(4)} ${mib(r.bytes).padStart(9)} ${String(r.ms).padStart(5)} ms  ${r.name}`);
    console.log(`rss: ${mib(idle.rss)} idle -> ${mib(busy.rss)} after (peak ${mib(busy.peak)} of a ${HEAP_MB} MiB cap)`);
    beforeQuery();
    const alive = server.exitCode === null;
    console.log(`outcome: server ${alive ? "still up, no restart" : `EXITED with code ${server.exitCode}`}`);
    if (log.trim()) console.log(`server log: ${log.trim().split("\n").slice(0, 5).join(" | ")}`);
    if (!alive) process.exitCode = 1;
  } finally {
    server.kill("SIGKILL");
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

await runAfter();
