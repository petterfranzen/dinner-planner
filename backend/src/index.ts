import { Phase, setPhase } from "./phase.js";

setPhase(Phase.StartingUp, "applying schema");
import "./db.js"; // ensures schema is applied before routes touch it
import { createApp } from "./app.js";
import { startPainting } from "./dishes.js";
import { removeOldShopping } from "./services/shoppingState.js";

const app = createApp();
// createApp does it at start; this is for a server that is never restarted.
setInterval(removeOldShopping, 24 * 60 * 60 * 1000).unref();

const port = Number(process.env.PORT ?? 4000);
const server = app.listen(port, () => {
  console.log(`dinner-planner backend listening on :${port}`);
  setPhase(Phase.Ready, `listening on :${port}`);
  startPainting();
});

// Compose sends SIGTERM on `stop`, and docker-monitor's control API stops
// this stack when a demo's lease expires — so this is a routine shutdown,
// not an incident, and saying so keeps the dashboard from showing a
// half-stopped stack as simply broken. SIGINT covers Ctrl-C in dev.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    setPhase(Phase.ShuttingDown, `received ${signal}`);
    server.close(() => process.exit(0));
  });
}
