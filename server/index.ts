import { serve } from "@hono/node-server";
import { migrate } from "./lib/db.ts";
import { startJobs } from "./lib/jobs.ts";
import { buildApp } from "./app.ts";
import { areas } from "./areas.ts";

migrate();
const app = buildApp();
for (const a of areas) a.start?.();
startJobs();
const port = Number(process.env.PORT ?? 4540);
serve({ fetch: app.fetch, port }, () => console.log(`Headstart API on http://localhost:${port}${process.env.OPENROUTER_API_KEY ? "" : "  (OPENROUTER_API_KEY not set: AI features will say so)"}`));
