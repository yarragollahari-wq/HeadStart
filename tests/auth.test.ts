import { test } from "node:test";
import assert from "node:assert/strict";
import { client, signedIn } from "./helpers.ts";

test("otp sign-in creates a user on the top plan and a session", async () => {
  const { c, email } = await signedIn();
  const me = await c.get("/api/auth/me");
  assert.equal(me.user.email, email);
  assert.equal(me.user.plan, "autopilot_max");
  assert.equal(me.quota.autoApplies.limit, 1000);
  assert.equal(me.quota.searchProfiles, 10);
});
test("wrong code is rejected and locked after 5 attempts", async () => {
  const c = client();
  await c.post("/api/auth/send-otp", { email: "x@example.com" });
  for (let i = 0; i < 5; i++) assert.equal((await c.req("POST", "/api/auth/verify-otp", { email: "x@example.com", code: "000000" })).status, 400);
  const r = await c.req("POST", "/api/auth/verify-otp", { email: "x@example.com", code: "000000" });
  assert.equal(r.data.code, "otp_locked");
});
test("unauthenticated me is 401", async () => {
  assert.equal((await client().req("GET", "/api/auth/me")).status, 401);
});
