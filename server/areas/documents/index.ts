import type { Hono } from "hono";
import type { Area } from "../../areas.ts";
import { registerCron } from "../../lib/jobs.ts";
import { run } from "../../lib/db.ts";
import { mountResumeRoutes } from "./routes-resume.ts";
import { mountLetterRoutes } from "./routes-letters.ts";

/** Area "documents". Owns server/areas/documents/** and its migrations (see docs/ARCHITECTURE.md). */
export const area: Area = {
  name: "documents",
  mount(app: Hono) {
    mountResumeRoutes(app);
    mountLetterRoutes(app);
  },
  start() {
    // A generation interrupted by a restart is marked failed so the builder stops waiting for it.
    run("UPDATE resumes SET task_status='failed' WHERE task_status='in_progress'");
    run("UPDATE cover_letters SET task_status='failed' WHERE task_status='in_progress'");
    registerCron("documents.cleanup", 6 * 3600_000, () => {
      run("DELETE FROM anonymous_scans WHERE user_id IS NULL AND created_at < ?", new Date(Date.now() - 30 * 864e5).toISOString());
    });
  },
};
