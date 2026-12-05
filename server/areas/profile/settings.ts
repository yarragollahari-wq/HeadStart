import type { Hono } from "hono";
import { z } from "zod";
import { all, get, json, now, run } from "../../lib/db.ts";
import { badRequest, body, notFound, query } from "../../lib/http.ts";
import { destroySession, requireUser } from "../../lib/auth.ts";
import { fileUrl, saveUpload } from "../../lib/files.ts";
import { PLANS, quota } from "../../lib/plan.ts";
import { publicUser } from "../../routes/auth.ts";
import { newReferralCode } from "./account.ts";

/** Plan caps shown on Settings › Subscription (spec 06 §4.6). Everyone is on Autopilot Max; nothing is charged. */
export const PLAN_CAPS = { auto_apply_monthly: 1000, search_profiles: 10, resumes: "Unlimited", cover_letters: "Unlimited", premium_templates: true, queue_priority: "Highest", priority_support: true };
const menuIds = ["dashboard", "my_documents", "jobs", "job_autopilot", "apply_agent", "profile", "account_settings", "preferences", "mcp_server", "twin", "contacts", "chrome_extension", "mock_interviews", "free_tools"];

export function subscriptionDetails(u: { id: string; plan: string; created_at: string }) {
  const p = PLANS.autopilot_max;
  return {
    is_paid: true, plan_caps: PLAN_CAPS, quota: quota(u),
    subscriptions: [{ plan_name: p.label, plan_id: "autopilot_max", plan_description: "Every feature, unlocked. No payment needed.", plan_billing_model: "recurring", plan_billing_interval: "month", plan_billing_interval_count: 1, plan_currency: "USD", plan_price_in_usd: "0.00", start_date: u.created_at, end_date: null, status: "active" }],
  };
}

// ---- preferences (résumé defaults; spec 06 §3.5 / 03 §2.8) ----
export const PREF_DEFAULTS = { primary_language: "us-english", primary_template: 14, primary_font_family: null as string | null, primary_date_format: "year-month", resume_naming_pattern: "legacy", cover_letter_naming_pattern: "legacy", naming_case: "normal", include_measurable_results: true };
const prefsSchema = z.object({
  primary_language: z.string().max(40), primary_template: z.coerce.number().int().min(1).max(999), primary_font_family: z.string().max(120).nullable(),
  primary_date_format: z.enum(["year-only", "year-full-month", "year-month"]),
  resume_naming_pattern: z.enum(["legacy", "name-type", "name-jobtitle", "name-company", "name-type-jobtitle", "name-type-company"]),
  cover_letter_naming_pattern: z.enum(["legacy", "name-type", "name-jobtitle", "name-company", "name-type-jobtitle", "name-type-company"]),
  naming_case: z.enum(["normal", "snake", "camel", "kebab"]), include_measurable_results: z.boolean(),
}).partial().strict();

// ---- referrals (spec 06 §3.7). Rewards grant nothing here (everything is unlocked) but are still counted. ----
const PER_REWARD = 3; const REWARD_DAYS = 7;
const DISPOSABLE = new Set(["mailinator.com", "guerrillamail.com", "guerrillamail.net", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com", "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com", "fakeinbox.com", "mintemail.com", "emailondeck.com", "mohmal.com", "tempail.com", "burnermail.io", "spamgourmet.com"]);
/** Gmail ignores dots and +tags; every provider ignores +tags. */
export function canonicalEmail(e: string): string {
  const [local = "", domain = ""] = e.toLowerCase().trim().split("@");
  const base = local.split("+")[0]!;
  const d = domain === "googlemail.com" ? "gmail.com" : domain;
  return `${d === "gmail.com" ? base.replace(/\./g, "") : base}@${d}`;
}
export function referralStatus(referrerEmail: string, friendEmail: string): "verified" | "rejected" {
  if (canonicalEmail(referrerEmail) === canonicalEmail(friendEmail)) return "rejected";
  if (DISPOSABLE.has(friendEmail.split("@")[1]?.toLowerCase() ?? "")) return "rejected";
  return "verified";
}
export function referralDetails(userId: string) {
  let me = get<any>("SELECT id, email, referral_code FROM users WHERE id=?", userId)!;
  if (!me.referral_code) { run("UPDATE users SET referral_code=? WHERE id=?", newReferralCode(), userId); me = get<any>("SELECT id, email, referral_code FROM users WHERE id=?", userId)!; }
  const joined = all<any>("SELECT id, email, created_at FROM users WHERE referred_by=? ORDER BY created_at DESC", userId).map((u) => ({ id: u.id, email: u.email, status: referralStatus(me.email, u.email), signed_up_at: u.created_at }));
  const pending = all<any>("SELECT email, sent_at, payload FROM auth_codes WHERE purpose='signup'").filter((r) => json<any>(r.payload, {}).ref === me.referral_code && !joined.some((j) => j.email === r.email)).map((r) => ({ id: `pending:${r.email}`, email: r.email, status: "pending" as const, signed_up_at: r.sent_at }));
  const verified = joined.filter((j) => j.status === "verified").length;
  return {
    enabled: true, referral_code: me.referral_code, referrals_per_reward: PER_REWARD, reward_days: REWARD_DAYS,
    friends_joined: verified, referrals_available: verified, rewards_earned: Math.floor(verified / PER_REWARD), progress: verified % PER_REWARD,
    has_active_subscription: true, active_reward_expires_at: null, rewards_grant_nothing: true,
    referrals: [...pending, ...joined],
  };
}

// ---- notifications: other areas insert rows (see public.ts notify()); the owner lists and marks them read ----
const notif = (r: any) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, read: !!r.read_at, read_at: r.read_at, created_at: r.created_at });

export function mountSettings(app: Hono) {
  app.get("/api/account/subscription", (c) => c.json(subscriptionDetails(requireUser(c))));
  /** Entitlements in the original's shape (spec 06 §4.1/4.6). */
  app.get("/api/user/details", (c) => {
    const u = requireUser(c);
    return c.json({ success: true, data: {
      user_type: u.role === "admin" ? "organization_admin" : "regular_user", is_subscribed: true, plan_name: PLANS.autopilot_max.label, plan_id: "autopilot_max",
      plan_price: 0, plan_currency: "USD", plan_billing_model: "recurring", plan_billing_interval: "month", plan_billing_interval_count: 1,
      subscription_start_date: u.created_at, subscription_end_date: null, subscription_status: "active", plan_caps: PLAN_CAPS,
      menu_json: [...menuIds, ...(u.role === "admin" ? ["enterprise_dashboard"] : [])].map((id) => ({ id })),
    } });
  });
  /** Any stray upgrade dialog shows "You're on our highest plan". */
  app.get("/api/autoapply-upgrade-options", (c) => { requireUser(c); return c.json({ success: true, data: { status: true, upgrade: { plans: [], blocked: "highest_plan", carries_over: false, current_plan: { id: "autopilot_max", name: PLANS.autopilot_max.label, price: 0, currency: "USD", billing_interval: "month", billing_interval_count: 1, auto_apply: 1000 } } } }); });

  app.put("/api/account/me", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ name: z.string().trim().max(120).optional(), avatar_url: z.string().max(500).nullable().optional() }));
    if (b.avatar_url && !/^\/uploads\/[A-Za-z0-9_]+$/.test(b.avatar_url) && !/^https:\/\//.test(b.avatar_url)) throw badRequest("Upload the picture or use an https:// URL");
    run("UPDATE users SET name=COALESCE(?, name), avatar_url=CASE WHEN ? THEN ? ELSE avatar_url END WHERE id=?", b.name ?? null, b.avatar_url !== undefined, b.avatar_url ?? null, u.id);
    return c.json({ user: publicUser(get<any>("SELECT * FROM users WHERE id=?", u.id)) });
  });
  app.post("/api/account/avatar", async (c) => {
    const u = requireUser(c);
    const f = await saveUpload(u.id, "public_avatar", (await c.req.formData()).get("file"), { maxBytes: 5 * 1024 * 1024, accept: /\.(png|jpe?g|webp|gif)$|^image\// });
    run("UPDATE users SET avatar_url=? WHERE id=?", fileUrl(f.id), u.id);
    return c.json({ success: true, url: fileUrl(f.id) });
  });
  app.post("/api/account/delete", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ email: z.string().trim().toLowerCase().min(1, "Please enter your email") }));
    if (b.email !== u.email.toLowerCase()) throw badRequest("Please enter the correct email", "email_mismatch");
    destroySession(c);
    run("DELETE FROM users WHERE id=?", u.id);
    return c.json({ success: true, message: "Account deleted successfully" });
  });

  app.get("/api/user/preferences", (c) => {
    const u = requireUser(c);
    return c.json({ preferences: { ...PREF_DEFAULTS, ...json<any>(u.prefs, {}) } });
  });
  app.put("/api/user/preferences", async (c) => {
    const u = requireUser(c);
    const b = await body(c, prefsSchema);
    const cur = json<any>(get<any>("SELECT prefs FROM users WHERE id=?", u.id)?.prefs, {});
    const next = { ...cur, ...b };
    run("UPDATE users SET prefs=? WHERE id=?", JSON.stringify(next), u.id);
    return c.json({ success: true, message: "Preferences saved", preferences: { ...PREF_DEFAULTS, ...next } });
  });

  app.get("/api/referrals/me", (c) => c.json({ success: true, data: referralDetails(requireUser(c).id) }));
  /** Claim a referral after signing in (code captured from /refer/<code> or ?ref=). Only for brand-new accounts. */
  app.post("/api/referrals/claim", async (c) => {
    const u = requireUser(c);
    const b = await body(c, z.object({ referral_code: z.string().regex(/^[0-9A-Za-z]{1,22}$/, "Invalid referral code") }));
    const me = get<any>("SELECT referred_by, created_at FROM users WHERE id=?", u.id)!;
    if (me.referred_by) return c.json({ success: true, data: { status: false, message: "Already referred", retry: false } });
    if (Date.now() - new Date(me.created_at).getTime() > 24 * 3600_000) return c.json({ success: true, data: { status: false, message: "Referrals only count for new accounts", retry: false } });
    const referrer = get<any>("SELECT id FROM users WHERE referral_code=?", b.referral_code);
    if (!referrer || referrer.id === u.id) return c.json({ success: true, data: { status: false, message: "Invalid referral code", retry: false } });
    run("UPDATE users SET referred_by=? WHERE id=?", referrer.id, u.id);
    return c.json({ success: true, data: { status: true, message: "Referral recorded", retry: false } });
  });

  app.get("/api/notifications", (c) => {
    const u = requireUser(c);
    const q = query(c, z.object({ unread: z.enum(["1", "0", "true", "false"]).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }));
    const onlyUnread = q.unread === "1" || q.unread === "true";
    const rows = all<any>(`SELECT * FROM notifications WHERE user_id=? ${onlyUnread ? "AND read_at IS NULL" : ""} ORDER BY created_at DESC LIMIT ?`, u.id, q.limit);
    const unread = get<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL", u.id)?.n ?? 0;
    return c.json({ notifications: rows.map(notif), unread });
  });
  app.post("/api/notifications/read-all", (c) => {
    const u = requireUser(c);
    const n = run("UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL", now(), u.id);
    return c.json({ ok: true, updated: n });
  });
  app.post("/api/notifications/:id/read", (c) => {
    const u = requireUser(c);
    if (!run("UPDATE notifications SET read_at=COALESCE(read_at, ?) WHERE id=? AND user_id=?", now(), c.req.param("id"), u.id)) throw notFound("Notification");
    return c.json({ ok: true });
  });
  app.delete("/api/notifications/:id", (c) => {
    const u = requireUser(c);
    if (!run("DELETE FROM notifications WHERE id=? AND user_id=?", c.req.param("id"), u.id)) throw notFound("Notification");
    return c.json({ ok: true });
  });
}
