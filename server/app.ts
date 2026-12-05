import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ApiError } from "./lib/http.ts";
import { authenticate } from "./lib/auth.ts";
import { authRoutes } from "./routes/auth.ts";
import { areas } from "./areas.ts";
import { getFile, readFileBytes } from "./lib/files.ts";

export function buildApp() {
  const app = new Hono();
  app.use("*", authenticate);
  app.onError((e, c) => {
    if (e instanceof ApiError) return c.json({ error: e.message, code: e.code, recovery: e.recovery, ...e.extra }, e.status as any);
    console.error(e);
    return c.json({ error: "Something went wrong on our side. Please try again." , code: "internal" }, 500);
  });
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api/auth", authRoutes);
  // Stored files: owner only, except kinds marked public (twin avatars, shared resume images).
  app.get("/uploads/:id", (c) => {
    const f = getFile(c.req.param("id"));
    const me = c.get("auth")?.user;
    if (!f || (!f.kind.startsWith("public") && f.user_id !== me?.id && me?.role !== "admin")) return c.json({ error: "Not found", code: "not_found" }, 404);
    return new Response(new Uint8Array(readFileBytes(f)), { headers: { "content-type": f.mime, "content-disposition": `inline; filename="${encodeURIComponent(f.filename)}"`, "cache-control": "private, max-age=3600" } });
  });
  for (const a of areas) a.mount(app);
  app.all("/api/*", (c) => c.json({ error: "Not found", code: "not_found" }, 404));

  // Production: serve the built SPA.
  const dist = path.resolve(import.meta.dirname, "../web/dist");
  if (existsSync(path.join(dist, "index.html"))) {
    app.use("/assets/*", serveStatic({ root: path.relative(process.cwd(), dist) }));
    // Root-level public files (favicon, fonts, template thumbnails...) copied from web/public.
    app.get("/:file{[^/]+\\.[a-z0-9]+}", serveStatic({ root: path.relative(process.cwd(), dist) }));
    const index = readFileSync(path.join(dist, "index.html"), "utf8");
    app.get("*", (c) => c.html(index));
  }
  return app;
}
