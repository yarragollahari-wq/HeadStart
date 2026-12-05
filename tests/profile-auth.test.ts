import { client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "../server/lib/db.ts";

let n = 0;
const mail = () => `pw${++n}-${Date.now() % 100000}@example.com`;
async function register(email = mail(), password = "secret123", extra: Record<string, unknown> = {}) {
  const c = client();
  const r = await c.post("/api/account/signup", { email, password, terms_accepted: true, ...extra });
  const v = await c.post("/api/account/verify", { email, code: r.dev_code, purpose: "signup" });
  return { c, email, password, user: v.user, verify: v };
}

test("the first account to sign up becomes the agency admin; later ones are users", async () => {
  const first = await register();
  assert.equal(first.user.role, "admin");
  assert.equal(first.verify.isNew, true);
  const second = await register();
  assert.equal(second.user.role, "user");
  assert.equal(second.user.plan, "autopilot_max");
});

test("sign-up needs terms, a valid email and a 6+ character password", async () => {
  const c = client();
  assert.equal((await c.req("POST", "/api/account/signup", { email: mail(), password: "secret123" })).status, 400);
  const short = await c.req("POST", "/api/account/signup", { email: mail(), password: "abc", terms_accepted: true });
  assert.equal(short.status, 400);
  assert.match(short.data.error, /at least 6 characters/);
  assert.equal((await c.req("POST", "/api/account/signup", { email: "nope", password: "secret123", terms_accepted: true })).status, 400);
});

test("no account exists until the email is verified; signing in before that asks for the code again", async () => {
  const email = mail();
  const c = client();
  const r = await c.post("/api/account/signup", { email: email.toUpperCase(), password: "secret123", terms_accepted: true });
  assert.ok(r.dev_code);
  assert.equal(r.email_verification_required, true);
  const early = await c.req("POST", "/api/account/signin", { email, password: "secret123" });
  assert.equal(early.status, 403);
  assert.equal(early.data.code, "email_not_confirmed");
  assert.equal((await c.req("GET", "/api/auth/me")).status, 401);
  const wrong = await c.req("POST", "/api/account/verify", { email, code: r.dev_code === "000000" ? "111111" : "000000", purpose: "signup" });
  assert.equal(wrong.data.code, "otp_invalid");
  await c.post("/api/account/verify", { email, code: r.dev_code, purpose: "signup" });
  const me = await c.get("/api/auth/me");
  assert.equal(me.user.email, email);
  // The code is single-use.
  assert.equal((await c.req("POST", "/api/account/verify", { email, code: r.dev_code, purpose: "signup" })).data.code, "otp_expired");
});

test("password sign-in works, wrong passwords and duplicate sign-ups are refused", async () => {
  const { email, password } = await register();
  const c = client();
  const bad = await c.req("POST", "/api/account/signin", { email, password: "wrong-pass" });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, "Invalid login credentials");
  const ok = await c.post("/api/account/signin", { email: `  ${email.toUpperCase()} `, password });
  assert.equal(ok.user.email, email);
  assert.equal((await c.get("/api/auth/me")).user.email, email);
  const dup = await client().req("POST", "/api/account/signup", { email, password: "another1", terms_accepted: true });
  assert.equal(dup.data.code, "user_exists");
});

test("resend has a 60 s cooldown", async () => {
  const email = mail();
  const c = client();
  await c.post("/api/account/signup", { email, password: "secret123", terms_accepted: true });
  const r = await c.req("POST", "/api/account/resend", { email, purpose: "signup" });
  assert.equal(r.status, 429);
  assert.equal(r.data.code, "otp_cooldown");
  run("UPDATE auth_codes SET sent_at=? WHERE email=?", new Date(Date.now() - 61_000).toISOString(), email);
  const again = await c.post("/api/account/resend", { email, purpose: "signup" });
  assert.ok(again.dev_code);
  await c.post("/api/account/verify", { email, code: again.dev_code, purpose: "signup" });
  assert.equal((await c.get("/api/auth/me")).user.email, email);
  assert.equal((await c.req("POST", "/api/account/resend", { email: mail(), purpose: "signup" })).data.code, "no_pending_signup");
});

test("password reset: code → signed in → new password works, old one doesn't", async () => {
  const { email, password } = await register();
  const c = client();
  const r = await c.post("/api/account/reset", { email });
  assert.ok(r.dev_code);
  const v = await c.post("/api/account/verify", { email, code: r.dev_code, purpose: "reset" });
  assert.equal(v.next, "/reset-password");
  assert.equal((await c.req("POST", "/api/account/password", { password: "abc" })).status, 400);
  await c.post("/api/account/password", { password: "brand-new-pass" });
  assert.equal((await client().req("POST", "/api/account/signin", { email, password })).status, 400);
  assert.equal((await client().req("POST", "/api/account/signin", { email, password: "brand-new-pass" })).status, 200);
  // Unknown emails get the same answer and no code.
  const unknown = await client().post("/api/account/reset", { email: mail() });
  assert.equal(unknown.status, true);
  assert.equal(unknown.dev_code, undefined);
});

test("passwordless OTP users can add a password through sign-up verification", async () => {
  const { c, email } = await signedIn();
  const noPw = await client().req("POST", "/api/account/signin", { email, password: "whatever1" });
  assert.equal(noPw.data.code, "no_password");
  const r = await client().post("/api/account/signup", { email, password: "secret123", terms_accepted: true });
  const v = await client().post("/api/account/verify", { email, code: r.dev_code, purpose: "signup" });
  assert.equal(v.isNew, false);
  assert.equal((await client().req("POST", "/api/account/signin", { email, password: "secret123" })).status, 200);
  assert.equal((await c.get("/api/auth/me")).user.email, email);
});

test("disabled accounts can't sign in", async () => {
  const { email, password, user } = await register();
  run("UPDATE users SET disabled_at=? WHERE id=?", new Date().toISOString(), user.id);
  const r = await client().req("POST", "/api/account/signin", { email, password });
  assert.equal(r.status, 403);
});

test("referral code and ?plan= are captured at sign-up; plan is stored for analytics only", async () => {
  const referrer = await register();
  const friend = await register(mail(), "secret123", { ref: referrer.user.referralCode, plan: "pro" });
  assert.equal(friend.user.plan, "autopilot_max");
  assert.equal(friend.user.prefs.requested_plan, "pro");
  const refs = await referrer.c.get("/api/referrals/me");
  assert.equal(refs.data.friends_joined, 1);
  assert.equal(refs.data.referrals[0].email, friend.email);
  assert.equal(refs.data.referrals[0].status, "verified");
});

test("Google sign-in is hidden without credentials and completes the OAuth code flow with them", async () => {
  assert.equal((await client().get("/api/account/config")).google, false);
  process.env.GOOGLE_CLIENT_ID = "cid"; process.env.GOOGLE_CLIENT_SECRET = "secret";
  const realFetch = globalThis.fetch;
  try {
    assert.equal((await client().get("/api/account/config")).google, true);
    const c = client();
    const start = await c.req("GET", "/api/account/google/start?next=%2Fdashboard%2Fjobs");
    assert.equal(start.status, 302);
    const loc = new URL(start.res.headers.get("location")!);
    assert.equal(loc.hostname, "accounts.google.com");
    const state = loc.searchParams.get("state")!;
    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      if (u.startsWith("https://oauth2.googleapis.com/token")) { assert.match(String(init.body), /code=abc/); return new Response(JSON.stringify({ access_token: "at" }), { headers: { "content-type": "application/json" } }); }
      if (u.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) return new Response(JSON.stringify({ sub: "g-123", email: "Googler@Example.com", email_verified: true, name: "Goo Gler", picture: "https://lh3.example/p.png" }), { headers: { "content-type": "application/json" } });
      return realFetch(url, init);
    }) as typeof fetch;
    const bad = await client({ cookie: c.cookie }).req("GET", `/api/account/google/callback?state=wrong&code=abc`);
    assert.match(bad.res.headers.get("location")!, /signinerror/);
    const cb = await c.req("GET", `/api/account/google/callback?state=${state}&code=abc`);
    assert.equal(cb.status, 302);
    assert.equal(cb.res.headers.get("location"), "/dashboard/jobs");
    const session = cb.res.headers.getSetCookie().find((x) => x.startsWith("hs_session="))!.split(";")[0]!;
    const me = await client({ cookie: session }).get("/api/auth/me");
    assert.equal(me.user.email, "googler@example.com");
    assert.equal(me.user.name, "Goo Gler");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET;
  }
});

test("the passwordless OTP endpoints still work", async () => {
  const { c } = await signedIn();
  assert.equal((await c.get("/api/auth/me")).user.plan, "autopilot_max");
});
