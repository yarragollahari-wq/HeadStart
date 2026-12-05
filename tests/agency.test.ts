import { app, client } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { registered } from "./profile-fixtures.ts";
import { themeVars, hexToRgb, isDark } from "../server/areas/agency/settings.ts";
import { renderTemplate } from "../server/areas/agency/templates.ts";
import { signSsoToken } from "../server/areas/agency/index.ts";

const user = (email?: string) => registered(client, email);
// The first registered user in this file's fresh database is the admin.
const adminP = user("owner@agency.test");

/** Cookies from a response (the test client only keeps the first one). */
const cookies = (res: Response) => Object.fromEntries(res.headers.getSetCookie().map((x) => x.split(";")[0]!.split("=")).map(([k, ...v]) => [k, v.join("=")]));

test("theme variables derive from the brand colours", () => {
  const v = themeVars({ primary_color: "#0b4a45", secondary_color: "#e3f4f1" });
  assert.equal(v["--brand-primary"], "11, 74, 69");
  assert.equal(v["--header-active-text"], "255, 255, 255");
  assert.equal(v["--autopilot-tint"], "231, 237, 236");
  assert.equal(v["--autopilot-tint-soft"], "243, 246, 246");
  assert.equal(v["--loading-spinner"], "227, 244, 241");
  assert.equal(themeVars({ primary_color: "#ffe066", secondary_color: "#fff" })["--dashboard-active-text"], "0, 0, 0");
  assert.deepEqual(hexToRgb("#abc"), [170, 187, 204]);
  assert.equal(isDark([11, 74, 69]), true);
});

test("brand settings: admin only; saved overrides are served publicly", async () => {
  const admin = await adminP;
  assert.equal(admin.user.role, "admin");
  const member = await user();
  assert.equal((await member.c.req("GET", "/api/agency/brand-settings")).status, 403);
  assert.equal((await member.c.req("PUT", "/api/agency/brand-settings", { name: "Nope" })).status, 403);
  assert.equal((await client().req("GET", "/api/agency/brand-settings")).status, 401);
  const bad = await admin.c.req("PUT", "/api/agency/brand-settings", { primary_color: "red" });
  assert.equal(bad.status, 400);
  const r = await admin.c.put("/api/agency/brand-settings", { name: "Career Co", primary_color: "#1d4ed8", secondary_color: "#dbeafe", support_email_address: "help@career.co", terms_of_service_url: "https://career.co/terms" });
  assert.equal(r.settings.name, "Career Co");
  assert.equal(r.settings.payments_enabled, false);
  const pub = await client().get("/api/agency/brand");
  assert.equal(pub.appName, "Career Co");
  assert.equal(pub.vars["--brand-primary"], "29, 78, 216");
  assert.equal(pub.supportEmail, "help@career.co");
  assert.equal((await admin.c.req("PUT", "/api/agency/brand-settings", { logo_url: "javascript:alert(1)" })).status, 400);
});

test("logo upload is public so the sign-in page can show it", async () => {
  const admin = await adminP;
  const fd = new FormData();
  fd.set("file", new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" }));
  const res = await app.request("/api/agency/upload-image", { method: "POST", body: fd, headers: { cookie: admin.c.cookie } });
  const j: any = await res.json();
  assert.equal(res.status, 200);
  assert.equal((await client().req("GET", j.url)).status, 200);
});

test("email templates: list, save, render with placeholders, reset", async () => {
  const admin = await adminP;
  const list = await admin.c.get("/api/agency/email-templates");
  assert.deepEqual(list.templates.map((t: any) => t.code), ["invite_user", "welcome_email", "reset_password", "verify_email"]);
  assert.ok(list.placeholders.some((p: any) => p.token === "{{OTP}}"));
  await admin.c.put("/api/agency/email-templates/verify_email", { subject_line: "Code for {{AgencyName}}", body_html: "<p>Hi {{UserName}}, code {{OTP}}</p>" });
  const m = renderTemplate("verify_email", { OTP: "123456", UserName: "<Asha>", Email: "a@x.com" });
  assert.equal(m.subject, "Code for Career Co");
  assert.equal(m.html, "<p>Hi &lt;Asha&gt;, code 123456</p>");
  assert.match(m.text, /code 123456/);
  assert.equal((await admin.c.req("PUT", "/api/agency/email-templates/nope", { subject_line: "x", body_html: "y" })).status, 404);
  const reset = await admin.c.post("/api/agency/email-templates/verify_email/reset");
  assert.equal(reset.template.subject_line, "Verify your {{AgencyName}} email");
});

test("user management: list, search, add, edit, disable, delete with guards", async () => {
  const admin = await adminP;
  const u = await user("jessica@agency.test");
  const ov = await admin.c.get("/api/agency/users/overview");
  assert.ok(ov.total_users >= 2);
  assert.equal(ov.free_users, 0);
  const found = await admin.c.get("/api/agency/users?q=jessica");
  assert.equal(found.users.length, 1);
  assert.equal(found.users[0].plan_label, "Autopilot Max");
  const added = await admin.c.post("/api/agency/users", { name: "Invited Person", email: "Invitee@Agency.test", role: "user" });
  assert.equal(added.user.email, "invitee@agency.test");
  assert.equal((await admin.c.req("POST", "/api/agency/users", { name: "Dup", email: "invitee@agency.test", role: "user" })).data.code, "user_exists");
  assert.equal((await admin.c.put(`/api/agency/users/${u.userId}`, { name: "Jess" })).user.name, "Jess");
  assert.equal((await admin.c.req("PUT", `/api/agency/users/${admin.userId}`, { role: "user" })).data.code, "self_role");
  assert.equal((await u.c.req("GET", "/api/agency/users")).status, 403);
  // Disable signs the user out everywhere.
  await admin.c.post(`/api/agency/users/${u.userId}/disable`, { disabled: true });
  assert.equal((await u.c.req("GET", "/api/auth/me")).status, 401);
  assert.equal((await admin.c.get("/api/agency/users?status=disabled")).users[0].id, u.userId);
  assert.equal((await client().req("POST", "/api/account/signin", { email: u.email, password: "secret123" })).status, 403);
  await admin.c.post(`/api/agency/users/${u.userId}/disable`, { disabled: false });
  assert.equal((await client().req("POST", "/api/account/signin", { email: u.email, password: "secret123" })).status, 200);
  assert.equal((await admin.c.req("POST", `/api/agency/users/${admin.userId}/disable`, { disabled: true })).data.code, "self_disable");
  assert.equal((await admin.c.req("DELETE", `/api/agency/users/${admin.userId}`)).data.code, "self_delete");
  await admin.c.put(`/api/agency/users/${added.user.id}`, { role: "admin" });
  assert.equal((await admin.c.req("DELETE", `/api/agency/users/${added.user.id}`)).data.code, "admin_delete");
  await admin.c.del(`/api/agency/users/${u.userId}`);
  assert.equal((await admin.c.get("/api/agency/users?q=jessica")).users.length, 0);
});

test("impersonation: view as a user with a banner, then exit back to the admin", async () => {
  const admin = await adminP;
  const target = await user("viewed@agency.test");
  const member = await user();
  assert.equal((await member.c.req("POST", `/api/agency/users/${target.userId}/impersonate`)).status, 403);
  assert.equal((await client().get("/api/agency/impersonation")).active, false);
  const res = await app.request(`/api/agency/users/${target.userId}/impersonate`, { method: "POST", headers: { cookie: admin.c.cookie } });
  assert.equal(res.status, 200);
  const ck = cookies(res);
  assert.ok(ck.hs_session && ck.hs_admin_session);
  const asUser = client({ cookie: `hs_session=${ck.hs_session}; hs_admin_session=${ck.hs_admin_session}` });
  assert.equal((await asUser.get("/api/auth/me")).user.email, "viewed@agency.test");
  const banner = await asUser.get("/api/agency/impersonation");
  assert.equal(banner.active, true);
  assert.equal(banner.admin.email, "owner@agency.test");
  // While viewing as the user, admin endpoints are closed.
  assert.equal((await asUser.req("GET", "/api/agency/users")).status, 403);
  // The admin's own session still works in parallel.
  assert.equal((await admin.c.get("/api/auth/me")).user.role, "admin");
  const exit = await app.request("/api/agency/impersonation/exit", { method: "POST", headers: { cookie: asUser.cookie } });
  const j: any = await exit.json();
  assert.equal(j.restored, true);
  const back = cookies(exit);
  assert.equal(back.hs_session, admin.c.cookie.split("=")[1]);
  assert.equal((await client({ cookie: `hs_session=${back.hs_session}` }).get("/api/auth/me")).user.email, "owner@agency.test");
  // The impersonation session is gone.
  assert.equal((await client({ cookie: `hs_session=${ck.hs_session}` }).req("GET", "/api/auth/me")).status, 401);
  assert.equal((await target.c.req("POST", "/api/agency/impersonation/exit")).data.code, "not_impersonating");
});

test("SSO: a JWT signed with the generated secret signs the user in", async () => {
  const admin = await adminP;
  const noKey = await client().req("POST", "/api/agency/sso", { token: "a.b.c.d.e.f" });
  assert.equal(noKey.data.code, "sso_not_configured");
  const { jwt_key } = await admin.c.post("/api/agency/jwt-secret-key");
  assert.ok(jwt_key.length > 20);
  const masked = await admin.c.get("/api/agency/brand-settings");
  assert.equal(masked.settings.jwt_key, "••••••••");
  assert.equal(masked.settings.jwt_key_hint, jwt_key.slice(-4));
  const c = client();
  const tok = signSsoToken(jwt_key, { email: "SSO.User@agency.test", name: "Sso User", exp: Math.floor(Date.now() / 1000) + 60 });
  await c.post("/api/agency/sso", { token: tok });
  assert.equal((await c.get("/api/auth/me")).user.email, "sso.user@agency.test");
  assert.equal((await client().req("POST", "/api/agency/sso", { token: signSsoToken("wrong-secret", { email: "x@y.z" }) })).status, 401);
  const expired = signSsoToken(jwt_key, { email: "x@agency.test", exp: Math.floor(Date.now() / 1000) - 5 });
  assert.equal((await client().req("POST", "/api/agency/sso", { token: expired })).data.code, "sso_expired");
});
