import type { Hono } from "hono";
import type { Area } from "../../areas.ts";
import { registerCron } from "../../lib/jobs.ts";
import { onJobEvent } from "../jobs/public.ts";
import { routes } from "./routes.ts";
import { dispatch, recover } from "./pipeline.ts";
import { runAutopilot } from "./scheduler.ts";

/** Area "apply": Auto-Apply pipeline, browser workers, receipts, saved answers, inbox, board passwords (spec 02). */
const pendingUsers = new Set<string>();
let debounce: NodeJS.Timeout | null = null;
export const area: Area = {
  name: "apply",
  mount(app: Hono) {
    app.route("/api", routes);
    // A new match in a lane with auto-apply on is picked up within seconds (debounced per burst of matches).
    onJobEvent((e) => {
      if (e.type !== "new_match" || !e.laneId) return;
      pendingUsers.add(e.userId);
      if (debounce) return;
      debounce = setTimeout(() => { debounce = null; const users = [...pendingUsers]; pendingUsers.clear(); for (const u of users) void runAutopilot(u).catch((err) => console.error("[apply autopilot]", err)); }, 5_000);
      debounce.unref();
    });
  },
  start() {
    recover();
    registerCron("apply:dispatch", 15_000, () => dispatch());
    if (process.env.APPLY_AUTOPILOT !== "0") registerCron("apply:autopilot", 10 * 60_000, async () => { await runAutopilot(); });
  },
};
