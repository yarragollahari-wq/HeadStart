import { client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { notify } from "../server/areas/profile/public.ts";
import { canonicalEmail, referralStatus } from "../server/areas/profile/settings.ts";
import { registered } from "./profile-fixtures.ts";
const user = (email?: string) => registered(client, email);

test("subscription is Autopilot Max, read-only, with plan caps and the auto-apply counter", async () => {
  const { c } = await user();
  const s = await c.get("/api/account/subscription");
  assert.equal(s.is_paid, true);
  assert.equal(s.subscriptions[0].plan_name, "Autopilot Max");
  assert.equal(s.plan_caps.auto_apply_monthly, 1000);
  assert.equal(s.plan_caps.search_profiles, 10);
  assert.equal(s.quota.autoApplies.limit, 1000);
  const up = await c.get("/api/autoapply-upgrade-options");
  assert.equal(up.data.upgrade.blocked, "highest_plan");
  const d = await c.get("/api/user/details");
  assert.equal(d.data.is_subscribed, true);
});

test("preferences save and validate", async () => {
  const { c } = await user();
  const p = await c.get("/api/user/preferences");
  assert.equal(p.preferences.primary_template, 14);
  assert.equal(p.preferences.include_measurable_results, true);
  const r = await c.put("/api/user/preferences", { primary_date_format: "year-only", include_measurable_results: false, resume_naming_pattern: "name-type", naming_case: "kebab" });
  assert.equal(r.preferences.primary_date_format, "year-only");
  assert.equal((await c.get("/api/auth/me")).user.prefs.naming_case, "kebab");
  assert.equal((await c.req("PUT", "/api/user/preferences", { primary_date_format: "weird" })).status, 400);
  assert.equal((await c.req("PUT", "/api/user/preferences", { unknown_key: 1 })).status, 400);
});

test("display name updates; delete account needs the exact email", async () => {
  const { c, email } = await signedIn();
  assert.equal((await c.put("/api/account/me", { name: "Asha" })).user.name, "Asha");
  const wrong = await c.req("POST", "/api/account/delete", { email: "other@example.com" });
  assert.equal(wrong.data.error, "Please enter the correct email");
  const ok = await c.post("/api/account/delete", { email: email.toUpperCase() });
  assert.equal(ok.message, "Account deleted successfully");
  assert.equal((await c.req("GET", "/api/auth/me")).status, 401);
  // The email can sign up again from scratch.
  const again = await signedIn(email);
  assert.equal((await again.c.get("/api/auth/me")).user.name, "");
});

test("referral rules: own Gmail variants and disposable addresses don't count", async () => {
  assert.equal(canonicalEmail("J.Doe+jobs@gmail.com"), "jdoe@gmail.com");
  assert.equal(canonicalEmail("j.doe+x@corp.com"), "j.doe@corp.com");
  assert.equal(referralStatus("jdoe@gmail.com", "j.d.o.e+2@googlemail.com"), "rejected");
  assert.equal(referralStatus("a@corp.com", "b@mailinator.com"), "rejected");
  assert.equal(referralStatus("a@corp.com", "b@corp.com"), "verified");
});

test("referral counters, link code and claim after sign-in", async () => {
  const ref = await user();
  const me = await ref.c.get("/api/referrals/me");
  assert.match(me.data.referral_code, /^[0-9a-z]{1,22}$/);
  assert.equal(me.data.friends_joined, 0);
  assert.equal(me.data.referrals_per_reward, 3);
  // OTP sign-up with ?ref=
  const c1 = client();
  const e1 = `friend1-${Date.now()}@example.com`;
  const { dev_code } = await c1.post("/api/auth/send-otp", { email: e1 });
  await c1.post("/api/auth/verify-otp", { email: e1, code: dev_code, ref: me.data.referral_code });
  // Claim after the fact (cookie captured by /refer/<code>)
  const f2 = await user();
  assert.equal((await f2.c.post("/api/referrals/claim", { referral_code: me.data.referral_code })).data.status, true);
  assert.equal((await f2.c.post("/api/referrals/claim", { referral_code: me.data.referral_code })).data.status, false);
  assert.equal((await ref.c.post("/api/referrals/claim", { referral_code: me.data.referral_code })).data.status, false);
  const f3 = await user(`friend3-${Date.now()}@mailinator.com`);
  await f3.c.post("/api/referrals/claim", { referral_code: me.data.referral_code });
  const after = await ref.c.get("/api/referrals/me");
  assert.equal(after.data.friends_joined, 2);
  assert.equal(after.data.progress, 2);
  assert.equal(after.data.rewards_earned, 0);
  assert.equal(after.data.referrals.filter((r: any) => r.status === "rejected").length, 1);
});

test("notifications: other areas insert, the owner lists and marks read", async () => {
  const a = await user(); const b = await user();
  const id = notify(a.userId, { kind: "new_match", title: "3 new matches", link: "/dashboard/jobs" });
  notify(a.userId, { kind: "apply", title: "Application sent" });
  const list = await a.c.get("/api/notifications");
  assert.equal(list.unread, 2);
  assert.equal(list.notifications[0].title, "Application sent");
  assert.equal((await b.c.req("POST", `/api/notifications/${id}/read`)).status, 404);
  await a.c.post(`/api/notifications/${id}/read`);
  assert.equal((await a.c.get("/api/notifications?unread=1")).notifications.length, 1);
  await a.c.post("/api/notifications/read-all");
  assert.equal((await a.c.get("/api/notifications")).unread, 0);
  await a.c.del(`/api/notifications/${id}`);
  assert.equal((await a.c.get("/api/notifications")).notifications.length, 1);
});
