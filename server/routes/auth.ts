import { Hono } from "hono";
import { z } from "zod";
import { get, insert, now, run } from "../lib/db.ts";
import { body, badRequest, rateLimit, ApiError } from "../lib/http.ts";
import { createSession, destroySession, requireUser, type User } from "../lib/auth.ts";
import { newId, randomToken, sha256 } from "../lib/util.ts";
import { sendEmail, emailConfigured } from "../lib/email.ts";
import { quota } from "../lib/plan.ts";

export const authRoutes = new Hono();
const ip = (c: any) => c.req.header("x-forwarded-for") ?? "local";
const OTP_MINUTES = 10;

authRoutes.post("/send-otp", rateLimit({ limit: 8, windowMs: 10 * 60_000, key: ip }), async (c) => {
  const { email } = await body(c, z.object({ email: z.string().trim().toLowerCase().email() }));
  const code = String(Math.floor(100000 + Math.random() * 900000));
  run("INSERT INTO otp_codes (email, code_hash, attempts, sent_at, expires_at) VALUES (?,?,0,?,?) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, attempts=0, sent_at=excluded.sent_at, expires_at=excluded.expires_at",
    email, sha256(code), now(), new Date(Date.now() + OTP_MINUTES * 60_000).toISOString());
  await sendEmail({ to: email, subject: `Your sign-in code is ${code}`, text: `Your Headstart sign-in code is ${code}. It expires in ${OTP_MINUTES} minutes.` });
  // Without an email provider the code is shown on the sign-in screen so local use still works.
  return c.json({ ok: true, ...(emailConfigured() || process.env.NODE_ENV === "production" ? {} : { dev_code: code }) });
});

authRoutes.post("/verify-otp", rateLimit({ limit: 20, windowMs: 10 * 60_000, key: ip }), async (c) => {
  const b = await body(c, z.object({ email: z.string().trim().toLowerCase().email(), code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"), ref: z.string().optional(), plan: z.string().optional() }));
  const row = get<any>("SELECT * FROM otp_codes WHERE email=?", b.email);
  if (!row || row.expires_at < now()) throw badRequest("That code has expired. Send a new one.", "otp_expired");
  if (row.attempts >= 5) throw badRequest("Too many attempts. Send a new code.", "otp_locked");
  if (row.code_hash !== sha256(b.code)) { run("UPDATE otp_codes SET attempts=attempts+1 WHERE email=?", b.email); throw badRequest("That code isn't right. Check the email and try again.", "otp_invalid"); }
  run("DELETE FROM otp_codes WHERE email=?", b.email);
  let user = get<User>("SELECT * FROM users WHERE email=?", b.email);
  const isNew = !user;
  if (!user) {
    const id = newId("usr");
    const referrer = b.ref ? get<any>("SELECT id FROM users WHERE referral_code=?", b.ref) : undefined;
    const first = !get("SELECT 1 FROM users LIMIT 1");
    insert("users", { id, email: b.email, name: "", role: first ? "admin" : "user", plan: "autopilot_max", referral_code: randomToken(6).replace(/[-_]/g, "x").toLowerCase(), referred_by: referrer?.id ?? null, created_at: now() });
    user = get<User>("SELECT * FROM users WHERE id=?", id)!;
  }
  createSession(c, user.id);
  run("UPDATE users SET last_seen_at=? WHERE id=?", now(), user.id);
  return c.json({ user: publicUser(user), isNew });
});

authRoutes.post("/signout", (c) => { destroySession(c); return c.json({ ok: true }); });

authRoutes.get("/me", (c) => {
  const a = c.get("auth");
  if (!a) throw new ApiError(401, "Sign in to continue", { code: "unauthenticated" });
  return c.json({ user: publicUser(a.user), quota: quota(a.user) });
});

export const publicUser = (u: User) => ({
  id: u.id, email: u.email, name: u.name, avatarUrl: u.avatar_url, role: u.role, plan: u.plan,
  onboardingStep: u.onboarding_step, onboardingCompletedAt: u.onboarding_completed_at, referralCode: u.referral_code, createdAt: u.created_at,
  prefs: JSON.parse(u.prefs || "{}"),
});
export { requireUser };
