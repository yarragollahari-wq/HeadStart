import type { Context, Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Area } from "../../areas.ts";
import { all, get, insert, now, run } from "../../lib/db.ts";
import { ApiError, badRequest, body, forbidden, notFound, query, rateLimit } from "../../lib/http.ts";
import { COOKIE, createSession, requireAdmin, requireUser, type User } from "../../lib/auth.ts";
import { appUrl, decrypt, encrypt, newId, randomToken, sha256 } from "../../lib/util.ts";
import { fileUrl, saveUpload } from "../../lib/files.ts";
import { PLANS, planOf } from "../../lib/plan.ts";
import { getBrand, saveBrand, themeVars, type BrandSettings } from "./settings.ts";
import { listTemplates, PLACEHOLDERS, resetTemplate, saveTemplate, templateExists } from "./templates.ts";
import { sendTemplateEmail } from "./public.ts";

/** Cookie that keeps the admin's own session token while they view the app as another user. */
export const ADMIN_COOKIE = "hs_admin_session";
const HEX = /^#[0-9a-f]{6}$/i;
const urlOrEmpty = z.union([z.literal(""), z.string().trim().url().max(500)]);

function publicBrand() {
  const b = getBrand();
  return {
    appName: b.name || "Headstart", logoUrl: b.logo_url, faviconUrl: b.favicon_url,
    primaryColor: b.primary_color, secondaryColor: b.secondary_color, supportEmail: b.support_email_address || null,
    termsOfServiceUrl: b.terms_of_service_url || null, privacyPolicyUrl: b.privacy_policy_url || null,
    hideGoogleOAuth: b.hide_google_oauth, vars: themeVars(b),
  };
}
function adminBrand(b: BrandSettings) {
  const { jwt_key_enc, ...rest } = b;
  return { ...rest, jwt_key: jwt_key_enc ? "••••••••" : null, payments_enabled: false };
}

const ROLE_LABEL: Record<string, string> = { admin: "Admin", user: "User" };
function agencyUser(u: any) {
  const plan = planOf(u);
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, role_label: ROLE_LABEL[u.role] ?? "User",
    plan: u.plan, plan_label: plan.label, status: u.disabled_at ? "disabled" : "active",
    disabled_at: u.disabled_at, created_at: u.created_at, last_seen_at: u.last_seen_at,
    onboarding_done: u.onboarding_step === "done",
  };
}
const tableExists = (t: string) => !!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", t);
function target(c: Context, admin: User) {
  const u = get<any>("SELECT * FROM users WHERE id=?", c.req.param("id"));
  if (!u) throw notFound("User");
  return { u, self: u.id === admin.id };
}

// ---- SSO (spec 06 §1.7): HS256 JWT signed with the agency SSO secret ----
const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export function signSsoToken(secret: string, claims: Record<string, unknown>): string {
  const h = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" })); const p = b64url(JSON.stringify(claims));
  return `${h}.${p}.${createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`;
}
export function verifySsoToken(secret: string, token: string): { email: string; name?: string } {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw badRequest("Invalid SSO response", "sso_invalid");
  let header: any; let claims: any;
  try { header = JSON.parse(Buffer.from(h, "base64url").toString()); claims = JSON.parse(Buffer.from(p, "base64url").toString()); } catch { throw badRequest("Invalid SSO response", "sso_invalid"); }
  if (header.alg !== "HS256") throw badRequest("SSO authentication failed", "sso_invalid");
  const expect = createHmac("sha256", secret).update(`${h}.${p}`).digest();
  const got = Buffer.from(s, "base64url");
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) throw new ApiError(401, "SSO authentication failed", { code: "sso_invalid" });
  if (typeof claims.exp === "number" && claims.exp * 1000 < Date.now()) throw new ApiError(401, "SSO authentication failed", { code: "sso_expired" });
  const email = String(claims.email ?? "").trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) throw badRequest("Invalid SSO response", "sso_invalid");
  return { email, name: typeof claims.name === "string" ? claims.name.slice(0, 120) : undefined };
}

function newUser(email: string, name: string, role: "user" | "admin" = "user"): any {
  const id = newId("usr");
  const first = !get("SELECT 1 FROM users LIMIT 1");
  insert("users", { id, email, name, role: first ? "admin" : role, plan: "autopilot_max", referral_code: randomToken(6).replace(/[-_]/g, "x").toLowerCase(), email_verified_at: now(), created_at: now() });
  return get<any>("SELECT * FROM users WHERE id=?", id);
}

export function mountAgency(app: Hono) {
  // Public: brand + theme overrides, applied by the web app at load.
  app.get("/api/agency/brand", (c) => { c.header("cache-control", "no-cache"); return c.json(publicBrand()); });

  app.get("/api/agency/brand-settings", (c) => { requireAdmin(c); return c.json({ settings: adminBrand(getBrand()), payments: { enabled: false, message: "Payments are disabled in this build" } }); });
  app.put("/api/agency/brand-settings", async (c) => {
    requireAdmin(c);
    const b = await body(c, z.object({
      name: z.string().trim().min(1, "Agency Name is required").max(80).optional(),
      logo_url: z.string().max(500).nullable().optional(), favicon_url: z.string().max(500).nullable().optional(),
      primary_color: z.string().regex(HEX, "Use a hex colour like #0b4a45").optional(),
      secondary_color: z.string().regex(HEX, "Use a hex colour like #e3f4f1").optional(),
      support_email_address: z.union([z.literal(""), z.string().trim().email()]).optional(),
      terms_of_service_url: urlOrEmpty.optional(), privacy_policy_url: urlOrEmpty.optional(),
      hide_google_oauth: z.boolean().optional(),
    }).strict());
    for (const k of ["logo_url", "favicon_url"] as const) {
      const v = b[k];
      if (v && !/^\/uploads\/[A-Za-z0-9_]+$/.test(v) && !/^https:\/\//.test(v)) throw badRequest("Upload the image or use an https:// URL", "invalid_image_url");
    }
    return c.json({ settings: adminBrand(saveBrand(b)), brand: publicBrand() });
  });
  app.post("/api/agency/upload-image", async (c) => {
    const u = requireAdmin(c);
    const form = await c.req.formData();
    const f = await saveUpload(u.id, "public_brand", form.get("file"), { maxBytes: 5 * 1024 * 1024, accept: /\.(png|jpe?g|svg|ico|webp|gif)$|^image\// });
    return c.json({ success: true, url: fileUrl(f.id), file_id: f.id });
  });

  // SSO secret: shown once when generated, then only a masked hint.
  app.post("/api/agency/jwt-secret-key", (c) => {
    requireAdmin(c);
    const key = randomToken(32);
    saveBrand({ jwt_key_enc: encrypt(key), jwt_key_hint: key.slice(-4), jwt_key_created_at: now() });
    return c.json({ jwt_key: key });
  });
  app.post("/api/agency/sso", rateLimit({ limit: 30, windowMs: 10 * 60_000, key: (c) => c.req.header("x-forwarded-for") ?? "local" }), async (c) => {
    const { token } = await body(c, z.object({ token: z.string().min(10).max(4000) }));
    const b = getBrand();
    if (!b.jwt_key_enc) throw new ApiError(400, "SSO authentication failed", { code: "sso_not_configured", recovery: "Generate an SSO secret key under Enterprise › SSO & Auth." });
    const claims = verifySsoToken(decrypt(b.jwt_key_enc), token);
    let user = get<any>("SELECT * FROM users WHERE email=?", claims.email);
    if (user?.disabled_at) throw forbidden("This account has been disabled.");
    if (!user) user = newUser(claims.email, claims.name ?? "");
    createSession(c, user.id);
    run("UPDATE users SET last_seen_at=? WHERE id=?", now(), user.id);
    return c.json({ success: true, message: "Successfully signed in!" });
  });

  app.get("/api/agency/email-templates", (c) => { requireAdmin(c); return c.json({ templates: listTemplates(), placeholders: PLACEHOLDERS }); });
  app.put("/api/agency/email-templates/:code", async (c) => {
    requireAdmin(c);
    const code = c.req.param("code");
    if (!templateExists(code)) throw notFound("Template");
    const b = await body(c, z.object({ subject_line: z.string().trim().min(1, "Subject line is required").max(300), body_html: z.string().min(1, "Email body is required").max(100_000) }));
    return c.json({ success: true, message: "Template saved", template: saveTemplate(code, b.subject_line, b.body_html) });
  });
  app.post("/api/agency/email-templates/:code/reset", (c) => {
    requireAdmin(c);
    const code = c.req.param("code");
    if (!templateExists(code)) throw notFound("Template");
    return c.json({ template: resetTemplate(code) });
  });

  // ---- user management (spec 06 §5.6) ----
  app.get("/api/agency/users/overview", (c) => {
    requireAdmin(c);
    const n = (sql: string) => get<{ n: number }>(sql)?.n ?? 0;
    const total = n("SELECT COUNT(*) n FROM users");
    const active = n("SELECT COUNT(*) n FROM users WHERE disabled_at IS NULL");
    return c.json({
      total_users: total, subscribed_users: active, free_users: 0, disabled_users: total - active,
      admins: n("SELECT COUNT(*) n FROM users WHERE role='admin'"),
      maximum_allowed_users: null, plan_name: PLANS.autopilot_max.label,
      total_resumes_count: tableExists("resumes") ? n("SELECT COUNT(*) n FROM resumes") : 0,
      subscription_end_date: null,
    });
  });
  app.get("/api/agency/users", (c) => {
    requireAdmin(c);
    const q = query(c, z.object({ q: z.string().max(200).optional(), status: z.enum(["", "active", "disabled"]).optional(), role: z.enum(["", "admin", "user"]).optional(), page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(10) }));
    const where: string[] = []; const params: string[] = [];
    if (q.q?.trim()) { where.push("(lower(email) LIKE ? OR lower(name) LIKE ?)"); const t = `%${q.q.trim().toLowerCase()}%`; params.push(t, t); }
    if (q.status === "active") where.push("disabled_at IS NULL");
    if (q.status === "disabled") where.push("disabled_at IS NOT NULL");
    if (q.role) { where.push("role=?"); params.push(q.role); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = get<{ n: number }>(`SELECT COUNT(*) n FROM users ${w}`, ...params)?.n ?? 0;
    const rows = all<any>(`SELECT * FROM users ${w} ORDER BY created_at DESC LIMIT ? OFFSET ?`, ...params, q.page_size, (q.page - 1) * q.page_size);
    return c.json({ users: rows.map(agencyUser), total, page: q.page, page_size: q.page_size, has_more: q.page * q.page_size < total });
  });
  app.post("/api/agency/users", async (c) => {
    requireAdmin(c);
    const b = await body(c, z.object({ name: z.string().trim().min(1, "Name is required").max(120), email: z.string().trim().toLowerCase().email("Enter a valid email"), role: z.enum(["user", "admin"]) }));
    if (get("SELECT 1 FROM users WHERE email=?", b.email)) throw badRequest("A user with this email already exists", "user_exists");
    const u = newUser(b.email, b.name, b.role);
    let invited = true;
    try { await sendTemplateEmail("invite_user", b.email, { UserName: b.name, ConfirmationURL: `${appUrl()}/signin?email=${encodeURIComponent(b.email)}` }); } catch { invited = false; }
    return c.json({ success: true, message: "User Added Successfully.", user: agencyUser(u), invited });
  });
  app.put("/api/agency/users/:id", async (c) => {
    const admin = requireAdmin(c);
    const { u, self } = target(c, admin);
    const b = await body(c, z.object({ name: z.string().trim().min(1, "Name is required").max(120).optional(), role: z.enum(["user", "admin"]).optional() }));
    if (self && b.role && b.role !== u.role) throw badRequest("You can't change your own role", "self_role");
    run("UPDATE users SET name=COALESCE(?, name), role=COALESCE(?, role) WHERE id=?", b.name ?? null, b.role ?? null, u.id);
    return c.json({ success: true, message: "User Updated Successfully.", user: agencyUser(get("SELECT * FROM users WHERE id=?", u.id)) });
  });
  app.post("/api/agency/users/:id/disable", async (c) => {
    const admin = requireAdmin(c);
    const { u, self } = target(c, admin);
    const { disabled } = await body(c, z.object({ disabled: z.boolean() }));
    if (self) throw badRequest("You can't disable your own account", "self_disable");
    run("UPDATE users SET disabled_at=? WHERE id=?", disabled ? now() : null, u.id);
    if (disabled) { run("DELETE FROM sessions WHERE user_id=?", u.id); run("UPDATE api_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", now(), u.id); }
    return c.json({ success: true, message: disabled ? "User disabled." : "User enabled.", user: agencyUser(get("SELECT * FROM users WHERE id=?", u.id)) });
  });
  app.delete("/api/agency/users/:id", (c) => {
    const admin = requireAdmin(c);
    const { u, self } = target(c, admin);
    if (self) throw badRequest("You can't delete your own account here. Use Account Settings › Delete Account.", "self_delete");
    if (u.role === "admin") throw badRequest("Admins can't be deleted. Change their role to User first.", "admin_delete");
    run("DELETE FROM users WHERE id=?", u.id);
    return c.json({ success: true, message: "User Deleted Successfully." });
  });

  // ---- impersonation: "view as user" ----
  app.post("/api/agency/users/:id/impersonate", (c) => {
    const admin = requireAdmin(c);
    const auth = c.get("auth")!;
    if (auth.kind !== "session") throw forbidden("Viewing as a user needs a browser session");
    const { u, self } = target(c, admin);
    if (self) throw badRequest("That's you", "self_impersonate");
    if (u.disabled_at) throw badRequest("This user is disabled. Enable them first.", "user_disabled");
    const adminToken = getCookie(c, COOKIE)!;
    const sessionId = createSession(c, u.id);
    insert("agency_impersonations", { id: newId("imp"), session_id: sessionId, admin_id: admin.id, target_id: u.id, created_at: now() });
    setCookie(c, ADMIN_COOKIE, adminToken, { httpOnly: true, sameSite: "Lax", path: "/", maxAge: 12 * 3600, secure: appUrl().startsWith("https") });
    return c.json({ success: true, user: agencyUser(u) });
  });
  app.get("/api/agency/impersonation", (c) => {
    const a = c.get("auth");
    const imp = a?.sessionId ? get<any>("SELECT * FROM agency_impersonations WHERE session_id=? AND ended_at IS NULL", a.sessionId) : undefined;
    if (!imp) return c.json({ active: false });
    const admin = get<any>("SELECT id, email, name FROM users WHERE id=?", imp.admin_id);
    return c.json({ active: true, since: imp.created_at, admin, target: { id: a!.user.id, email: a!.user.email, name: a!.user.name } });
  });
  app.post("/api/agency/impersonation/exit", (c) => {
    requireUser(c);
    const a = c.get("auth")!;
    const imp = a.sessionId ? get<any>("SELECT * FROM agency_impersonations WHERE session_id=? AND ended_at IS NULL", a.sessionId) : undefined;
    if (!imp) throw badRequest("You are not viewing as another user", "not_impersonating");
    run("UPDATE agency_impersonations SET ended_at=? WHERE id=?", now(), imp.id);
    run("DELETE FROM sessions WHERE id=?", imp.session_id);
    const adminToken = getCookie(c, ADMIN_COOKIE);
    deleteCookie(c, ADMIN_COOKIE, { path: "/" });
    const s = adminToken ? get<any>("SELECT * FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?", sha256(adminToken), imp.admin_id, now()) : undefined;
    if (!s) { deleteCookie(c, COOKIE, { path: "/" }); return c.json({ success: true, restored: false }); }
    setCookie(c, COOKIE, adminToken!, { httpOnly: true, sameSite: "Lax", path: "/", expires: new Date(s.expires_at), secure: appUrl().startsWith("https") });
    return c.json({ success: true, restored: true });
  });
}

/** Area "agency". Owns server/areas/agency/** and its migrations (see docs/ARCHITECTURE.md). */
export const area: Area = {
  name: "agency",
  mount(app: Hono) { mountAgency(app); },
};
