import type { Context, Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import { get, insert, json, now, run } from "../../lib/db.ts";
import { ApiError, badRequest, body, forbidden, rateLimit } from "../../lib/http.ts";
import { createSession, requireUser, type User } from "../../lib/auth.ts";
import { appUrl, hashPassword, newId, randomToken, sha256, verifyPassword } from "../../lib/util.ts";
import { emailConfigured } from "../../lib/email.ts";
import { publicUser } from "../../routes/auth.ts";
import { getBrand, sendTemplateEmail } from "../agency/public.ts";

/**
 * Email + password accounts (spec 06 §1). OTP codes are only for verifying the email and for password reset —
 * the passwordless /api/auth/send-otp + verify-otp pair (server/routes/auth.ts) keeps working alongside.
 */
const CODE_MINUTES = 10;
const RESEND_SECONDS = 60;
const MAX_ATTEMPTS = 5;
type Purpose = "signup" | "reset";
const ip = (c: Context) => c.req.header("x-forwarded-for") ?? "local";
const email = z.string().trim().toLowerCase().email("Please enter your email");
const devCodes = () => !emailConfigured() && process.env.NODE_ENV !== "production";
const REF_RE = /^[0-9A-Za-z]{1,22}$/;
export const PLAN_PARAMS = ["free", "pro", "autopilot", "autopilot-max", "monthly", "yearly", "lifetime"];

export const newReferralCode = () => randomToken(6).replace(/[-_]/g, "x").toLowerCase();
/** Safe in-app redirect target: "/x" but never "//" or "/\" (spec 06 §7). */
export const safeNext = (n: unknown) => (typeof n === "string" && /^\/(?![/\\])/.test(n) ? n : null);

async function issueCode(to: string, purpose: Purpose, payload: Record<string, unknown>, userName = ""): Promise<{ sent: boolean; dev_code?: string; cooldown?: number }> {
  const row = get<any>("SELECT * FROM auth_codes WHERE email=? AND purpose=?", to, purpose);
  const wait = row ? Math.ceil((new Date(row.sent_at).getTime() + RESEND_SECONDS * 1000 - Date.now()) / 1000) : 0;
  if (wait > 0) {
    // Keep the newest payload (e.g. a re-submitted sign-up password) but don't send another email yet.
    run("UPDATE auth_codes SET payload=? WHERE email=? AND purpose=?", JSON.stringify({ ...json(row.payload), ...payload }), to, purpose);
    return { sent: false, cooldown: wait };
  }
  const code = String(Math.floor(100000 + Math.random() * 900000));
  run(`INSERT INTO auth_codes (email, purpose, code_hash, attempts, payload, sent_at, expires_at) VALUES (?,?,?,0,?,?,?)
       ON CONFLICT(email, purpose) DO UPDATE SET code_hash=excluded.code_hash, attempts=0, payload=excluded.payload, sent_at=excluded.sent_at, expires_at=excluded.expires_at`,
    to, purpose, sha256(code), JSON.stringify({ ...json(row?.payload), ...payload }), now(), new Date(Date.now() + CODE_MINUTES * 60_000).toISOString());
  await sendTemplateEmail(purpose === "reset" ? "reset_password" : "verify_email", to, { OTP: code, UserName: userName });
  return { sent: true, ...(devCodes() ? { dev_code: code } : {}) };
}
function checkCode(to: string, purpose: Purpose, code: string): any {
  const row = get<any>("SELECT * FROM auth_codes WHERE email=? AND purpose=?", to, purpose);
  if (!row) throw badRequest("That code has expired. Send a new one.", "otp_expired");
  if (row.expires_at < now()) throw badRequest("That code has expired. Send a new one.", "otp_expired");
  if (row.attempts >= MAX_ATTEMPTS) throw badRequest("Too many attempts. Send a new code.", "otp_locked");
  if (row.code_hash !== sha256(code)) { run("UPDATE auth_codes SET attempts=attempts+1 WHERE email=? AND purpose=?", to, purpose); throw badRequest("That code isn't right. Check the email and try again.", "otp_invalid"); }
  run("DELETE FROM auth_codes WHERE email=? AND purpose=?", to, purpose);
  return { ...row, payload: json<any>(row.payload, {}) };
}

/** Create an account. The first account in the workspace becomes the agency admin. */
export function createUser(o: { email: string; name?: string; passwordHash?: string | null; ref?: string | null; plan?: string | null; googleSub?: string | null; avatarUrl?: string | null }): User {
  const id = newId("usr");
  const first = !get("SELECT 1 FROM users LIMIT 1");
  const referrer = o.ref && REF_RE.test(o.ref) ? get<any>("SELECT id FROM users WHERE referral_code=?", o.ref) : undefined;
  const prefs = o.plan ? { requested_plan: o.plan } : {};
  insert("users", {
    id, email: o.email, name: o.name ?? "", role: first ? "admin" : "user", plan: "autopilot_max", referral_code: newReferralCode(),
    referred_by: referrer?.id ?? null, password_hash: o.passwordHash ?? null, email_verified_at: now(), google_sub: o.googleSub ?? null,
    avatar_url: o.avatarUrl ?? null, prefs, created_at: now(),
  });
  return get<User>("SELECT * FROM users WHERE id=?", id)!;
}
function welcome(u: User) { void sendTemplateEmail("welcome_email", u.email, { UserName: u.name }).catch(() => {}); }
function login(c: Context, u: any) {
  if (u.disabled_at) throw forbidden("Your account has been disabled. Contact your administrator.");
  createSession(c, u.id);
  run("UPDATE users SET last_seen_at=? WHERE id=?", now(), u.id);
}
const fresh = (id: string) => get<User>("SELECT * FROM users WHERE id=?", id)!;

// ---- Google OAuth (shown only when GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set) ----
export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const googleRedirect = () => `${appUrl()}/api/account/google/callback`;
const STATE_COOKIE = "hs_google_state";

export function mountAccount(app: Hono) {
  const limit = (n: number) => rateLimit({ limit: n, windowMs: 10 * 60_000, key: ip });

  app.get("/api/account/config", (c) => c.json({ google: googleConfigured() && !getBrand().hide_google_oauth, emailConfigured: emailConfigured(), resendSeconds: RESEND_SECONDS, passwordMin: 6 }));

  app.post("/api/account/signup", limit(40), async (c) => {
    const b = await body(c, z.object({
      email, password: z.string().min(6, "Password should be at least 6 characters.").max(200),
      terms_accepted: z.literal(true, { message: "Please accept the Terms and Privacy policy" }),
      ref: z.string().max(40).optional().nullable(), plan: z.string().max(40).optional().nullable(),
    }));
    const existing = get<any>("SELECT * FROM users WHERE email=?", b.email);
    if (existing?.disabled_at) throw forbidden("Your account has been disabled. Contact your administrator.");
    if (existing?.password_hash) throw badRequest("User already registered", "user_exists");
    const plan = b.plan && PLAN_PARAMS.includes(b.plan) ? b.plan : null;
    const r = await issueCode(b.email, "signup", { password_hash: await hashPassword(b.password), ref: b.ref && REF_RE.test(b.ref) ? b.ref : null, plan }, existing?.name ?? "");
    return c.json({ status: true, message: "Check your email for the verification code", email_verification_required: true, ...r });
  });

  app.post("/api/account/signin", limit(40), async (c) => {
    const b = await body(c, z.object({ email, password: z.string().min(1, "Please enter your password").max(200) }));
    const u = get<any>("SELECT * FROM users WHERE email=?", b.email);
    if (u?.password_hash) {
      if (!(await verifyPassword(b.password, u.password_hash))) throw badRequest("Invalid login credentials", "invalid_credentials");
      login(c, u);
      return c.json({ status: true, user: publicUser(fresh(u.id)) });
    }
    // A sign-up that was never verified: send a fresh code and ask for it (the original's "Email not confirmed").
    const pending = get<any>("SELECT * FROM auth_codes WHERE email=? AND purpose='signup'", b.email);
    const pw = pending ? json<any>(pending.payload, {}).password_hash : null;
    if (pw && (await verifyPassword(b.password, pw))) {
      const r = await issueCode(b.email, "signup", {});
      throw new ApiError(403, "Email not confirmed", { code: "email_not_confirmed", extra: r });
    }
    if (u) throw badRequest("This account doesn't have a password yet. Use “Forgot Password?” to set one.", "no_password");
    throw badRequest("Invalid login credentials", "invalid_credentials");
  });

  app.post("/api/account/verify", limit(60), async (c) => {
    const b = await body(c, z.object({ email, code: z.string().trim().min(1, "Please enter the code").regex(/^\d{6}$/, "Enter the 6-digit code"), purpose: z.enum(["signup", "reset"]) }));
    const row = checkCode(b.email, b.purpose, b.code);
    let u = get<any>("SELECT * FROM users WHERE email=?", b.email);
    if (b.purpose === "reset") {
      if (!u) throw badRequest("That code has expired. Send a new one.", "otp_expired");
      run("UPDATE users SET email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?", now(), u.id);
      login(c, u);
      return c.json({ status: true, purpose: "reset", next: "/reset-password", user: publicUser(fresh(u.id)) });
    }
    const p = row.payload;
    if (!p.password_hash) throw badRequest("That code has expired. Send a new one.", "otp_expired");
    const isNew = !u;
    if (u) run("UPDATE users SET password_hash=?, email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?", p.password_hash, now(), u.id);
    else u = createUser({ email: b.email, passwordHash: p.password_hash, ref: p.ref, plan: p.plan });
    login(c, u);
    if (isNew) welcome(u);
    return c.json({ status: true, purpose: "signup", isNew, user: publicUser(fresh(u.id)) });
  });

  app.post("/api/account/resend", limit(30), async (c) => {
    const b = await body(c, z.object({ email, purpose: z.enum(["signup", "reset"]) }));
    if (b.purpose === "signup" && !get("SELECT 1 FROM auth_codes WHERE email=? AND purpose='signup'", b.email)) throw badRequest("There's no pending sign-up for this email. Register again.", "no_pending_signup");
    const u = get<any>("SELECT * FROM users WHERE email=?", b.email);
    if (b.purpose === "reset" && (!u || u.disabled_at)) return c.json({ status: true, sent: false });
    const r = await issueCode(b.email, b.purpose, {}, u?.name ?? "");
    if (!r.sent) throw new ApiError(429, `Please wait ${r.cooldown}s before requesting a new code.`, { code: "otp_cooldown", extra: { retry_in: r.cooldown } });
    return c.json({ status: true, message: "We've resent the verification code to your inbox. Please check your email", ...r });
  });

  app.post("/api/account/reset", limit(30), async (c) => {
    const b = await body(c, z.object({ email }));
    const u = get<any>("SELECT * FROM users WHERE email=?", b.email);
    // Same answer whether or not the account exists, so the form can't be used to probe emails.
    if (!u || u.disabled_at) return c.json({ status: true, sent: false });
    const r = await issueCode(b.email, "reset", {}, u.name);
    return c.json({ status: true, ...r });
  });

  app.post("/api/account/password", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ password: z.string().min(6, "Password should be at least 6 characters.").max(200) }));
    run("UPDATE users SET password_hash=?, email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?", await hashPassword(b.password), now(), u.id);
    return c.json({ status: true, message: "Password updated" });
  });

  app.get("/api/account/google/start", (c) => {
    if (!googleConfigured()) return c.redirect("/signin?signinerror=google_not_configured");
    const state = randomToken(16);
    const meta = Buffer.from(JSON.stringify({ next: safeNext(c.req.query("next")), ref: c.req.query("ref") ?? null, plan: c.req.query("plan") ?? null })).toString("base64url");
    setCookie(c, STATE_COOKIE, `${state}.${meta}`, { httpOnly: true, sameSite: "Lax", path: "/api/account/google", maxAge: 600, secure: appUrl().startsWith("https") });
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.search = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: googleRedirect(), response_type: "code", scope: "openid email profile", state, prompt: "select_account" }).toString();
    return c.redirect(u.toString());
  });

  app.get("/api/account/google/callback", async (c) => {
    const fail = (why: string) => { console.warn(`[google sign-in] ${why}`); return c.redirect("/signin?signinerror=1"); };
    const raw = getCookie(c, STATE_COOKIE) ?? "";
    deleteCookie(c, STATE_COOKIE, { path: "/api/account/google" });
    const [state, metaB64] = raw.split(".");
    if (!googleConfigured()) return fail("not configured");
    if (!state || state !== c.req.query("state")) return fail("state mismatch");
    const code = c.req.query("code");
    if (!code) return fail(c.req.query("error") ?? "no code");
    let meta: any = {}; try { meta = JSON.parse(Buffer.from(metaB64 ?? "", "base64url").toString()); } catch { /* ignore */ }
    try {
      const tr = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: googleRedirect(), grant_type: "authorization_code" }) });
      if (!tr.ok) return fail(`token ${tr.status}`);
      const tok: any = await tr.json();
      const ir = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${tok.access_token}` } });
      if (!ir.ok) return fail(`userinfo ${ir.status}`);
      const info: any = await ir.json();
      const mail = String(info.email ?? "").trim().toLowerCase();
      if (!info.sub || !mail || info.email_verified === false) return fail("email not verified");
      let u = get<any>("SELECT * FROM users WHERE google_sub=?", info.sub) ?? get<any>("SELECT * FROM users WHERE email=?", mail);
      if (u?.disabled_at) return c.redirect("/signin?signinerror=disabled");
      if (u) run("UPDATE users SET google_sub=COALESCE(google_sub, ?), name=CASE WHEN name='' THEN ? ELSE name END, avatar_url=COALESCE(avatar_url, ?), email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?", info.sub, info.name ?? "", info.picture ?? null, now(), u.id);
      else { u = createUser({ email: mail, name: info.name ?? "", googleSub: info.sub, avatarUrl: info.picture ?? null, ref: meta.ref, plan: meta.plan && PLAN_PARAMS.includes(meta.plan) ? meta.plan : null }); welcome(u); }
      login(c, u);
      return c.redirect(safeNext(meta.next) ?? "/dashboard");
    } catch (e: any) { return fail(e?.message ?? String(e)); }
  });
}
