import { app, client, mock } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { saveProfile } from "../server/lib/profile.ts";
import { createToken } from "../server/lib/auth.ts";
import { run } from "../server/lib/db.ts";
import { validRedirectUri } from "../server/areas/mcp/oauth.ts";
import { TOOLS, callTool, toolList } from "../server/areas/mcp/tools.ts";
import { sample } from "./documents-fixtures.ts";

let seq = 0;
async function signedIn() {
  const c = client(); const ip = { "x-forwarded-for": `10.8.0.${++seq}` };
  const email = `mcp${seq}-${Date.now() % 100000}@example.com`;
  const { data } = await c.req("POST", "/api/auth/send-otp", { email }, ip);
  const r = await c.req("POST", "/api/auth/verify-otp", { email, code: data.dev_code }, ip);
  return { c, userId: r.data.user.id as string };
}
async function rpc(pathname: string, msg: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(pathname, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", ...headers }, body: JSON.stringify(msg) });
  const text = await res.text(); let data: any = null; try { data = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, data, res };
}
const docsBuilt = existsSync(path.resolve(import.meta.dirname, "../server/areas/documents/public.ts"));
const jobsBuilt = existsSync(path.resolve(import.meta.dirname, "../server/areas/jobs/public.ts"));

test("MCP over HTTP with a bearer token: initialize, tools/list, tools/call, errors", async () => {
  const { userId } = await signedIn();
  saveProfile(userId, { sections: [], sectionsCount: {}, data: { "user-profile-personal-information-first-name_0": "Asha", "user-profile-personal-information-job-title_0": "Data Engineer", "user-profile-work-experience-job-title_0": "Data Engineer", "user-profile-work-experience-company-name_0": "Acme", "user-profile-skill-values_0": ["Python", "SQL"] } });
  const { token } = createToken(userId, "mcp_link", "test");
  const auth = { authorization: `Bearer ${token}` };

  const unauth = await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(unauth.status, 401);
  assert.match(unauth.res.headers.get("www-authenticate")!, /resource_metadata="http:\/\/localhost:4540\/\.well-known\/oauth-protected-resource\/mcp"/);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "Bearer nope" })).status, 401);
  // A browser session cookie is not enough for /mcp.
  const s = await signedIn();
  assert.equal((await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", cookie: s.c.cookie }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) })).status, 401);

  const init = await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } }, auth);
  assert.equal(init.status, 200);
  assert.equal(init.data.result.protocolVersion, "2025-06-18");
  assert.ok(init.data.result.capabilities.tools);
  assert.equal(init.data.result.serverInfo.name, "headstart");
  assert.ok(init.res.headers.get("mcp-session-id"));
  const old = await rpc("/mcp", { jsonrpc: "2.0", id: 9, method: "initialize", params: { protocolVersion: "1999-01-01" } }, auth);
  assert.equal(old.data.result.protocolVersion, "2025-06-18");
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, auth)).status, 202);

  const list = await rpc("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" }, auth);
  const names = list.data.result.tools.map((t: any) => t.name);
  assert.equal(names.length, 18);
  assert.deepEqual(names, TOOLS.map((t) => t.name));
  // Every tool of spec 05 §3.4 (update_resume_entry ≈ upsert_resume_entry, export_resume_pdf ≈ export_pdf).
  for (const n of ["list_resumes", "get_resume", "get_resume_section", "list_templates", "update_resume_entry", "remove_resume_entry", "reorder_entries", "reorder_sections", "set_template", "tailor_resume", "rewrite_section", "export_resume_pdf"]) assert.ok(names.includes(n), n);
  for (const t of list.data.result.tools) { assert.equal(t.inputSchema.type, "object"); assert.ok(t.description); }
  assert.ok(names.includes("tailor_resume") && names.includes("ats_check") && names.includes("search_jobs"));

  const prof = await rpc("/mcp", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_profile", arguments: {} } }, auth);
  assert.equal(prof.data.result.isError, false);
  assert.equal(prof.data.result.structuredContent.headline, "Data Engineer");
  assert.match(prof.data.result.content[0].text, /Acme/);

  const lr = await rpc("/mcp", { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "list_resumes", arguments: {} } }, auth);
  if (!docsBuilt) { assert.equal(lr.data.result.isError, true); assert.match(lr.data.result.content[0].text, /aren't available on this server yet/); }
  else { assert.equal(lr.data.result.isError, false, lr.data.result.content[0].text); assert.ok(Array.isArray(lr.data.result.structuredContent.resumes)); }
  const missing = await rpc("/mcp", { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "get_resume", arguments: { resume_id: "res_nope" } } }, auth);
  assert.equal(missing.data.result.isError, true);
  if (jobsBuilt) {
    const sj = await rpc("/mcp", { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "search_jobs", arguments: { query: "engineer", limit: 3 } } }, auth);
    assert.equal(sj.data.result.isError, false, sj.data.result.content[0].text);
    assert.ok(Array.isArray(sj.data.result.structuredContent.jobs));
  }

  const badArgs = await rpc("/mcp", { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_resume", arguments: { resume_id: 5 } } }, auth);
  assert.equal(badArgs.data.result.isError, true); assert.match(badArgs.data.result.content[0].text, /Invalid arguments/);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } }, auth)).data.error.code, -32602);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 7, method: "does/not/exist" }, auth)).data.error.code, -32601);
  const batch = await rpc("/mcp", [{ jsonrpc: "2.0", id: 10, method: "ping" }, { jsonrpc: "2.0", id: 11, method: "tools/list" }], auth);
  assert.equal(batch.data.length, 2);
  const parse = await app.request("/mcp", { method: "POST", headers: { "content-type": "application/json", ...auth }, body: "{not json" });
  assert.equal(parse.status, 400); assert.equal((await parse.json()).error.code, -32700);
  assert.equal((await app.request("/mcp", { method: "GET", headers: auth })).status, 405);
  const pre = await app.request("/mcp", { method: "OPTIONS", headers: { origin: "https://claude.ai", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
  assert.ok(pre.status === 204 || pre.status === 200); assert.equal(pre.headers.get("access-control-allow-origin"), "*");
});

test("settings API: private access link create, use, regenerate, disconnect", async () => {
  const { c } = await signedIn();
  const empty = await c.get("/api/mcp/connection");
  assert.deepEqual([empty.connected, empty.mcp_url], [false, "http://localhost:4540/mcp"]);
  const made = await c.post("/api/mcp/connection");
  assert.equal(made.rotated, false);
  assert.match(made.capability_url, /^http:\/\/localhost:4540\/c\/hs_[A-Za-z0-9_-]+\/mcp$/);
  assert.ok(made.api_key.startsWith(made.key_prefix));
  assert.equal(made.connect.mcp_json.mcpServers.headstart.url, made.capability_url);
  assert.equal(made.connect.claude_code_command, `claude mcp add --transport http headstart ${made.capability_url}`);
  const capPath = new URL(made.capability_url).pathname;
  assert.equal((await rpc(capPath, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${made.api_key}` })).status, 200);
  const got = await c.get("/api/mcp/connection");
  assert.equal(got.connected, true); assert.equal(got.key_available, true); assert.equal(got.api_key, made.api_key);
  assert.ok(got.key.last_used_at); assert.equal(got.key.name, "Headstart MCP");
  const rot = await c.post("/api/mcp/connection");
  assert.equal(rot.rotated, true); assert.notEqual(rot.api_key, made.api_key);
  assert.equal((await rpc(capPath, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
  assert.equal((await rpc(new URL(rot.capability_url).pathname, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);
  // Key no longer decryptable → connected but not retrievable.
  run("UPDATE mcp_links SET key_encrypted=NULL");
  const legacy = await c.get("/api/mcp/connection");
  assert.equal(legacy.connected, true); assert.equal(legacy.key_available, false); assert.equal(legacy.api_key, undefined);
  const off = await c.del("/api/mcp/connection");
  assert.equal(off.connected, false);
  assert.equal((await rpc(new URL(rot.capability_url).pathname, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
  assert.equal((await client().req("GET", "/api/mcp/connection")).status, 401);
});

test("OAuth 2.1: metadata, dynamic registration, authorization code + PKCE, refresh, revoke", async () => {
  const meta = await client().get("/.well-known/oauth-authorization-server");
  assert.equal(meta.issuer, "http://localhost:4540");
  assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);
  const prm = await client().get("/.well-known/oauth-protected-resource/mcp");
  assert.equal(prm.resource, "http://localhost:4540/mcp"); assert.deepEqual(prm.authorization_servers, ["http://localhost:4540"]);
  assert.ok(validRedirectUri("https://claude.ai/api/mcp/auth_callback") && validRedirectUri("http://127.0.0.1:33418/cb") && validRedirectUri("cursor://anysphere.cursor-retrieval/oauth/callback"));
  assert.ok(!validRedirectUri("http://evil.example/cb") && !validRedirectUri("javascript:alert(1)"));
  const badReg = await client().req("POST", "/mcp/oauth/register", { redirect_uris: ["http://evil.example/cb"] });
  assert.equal(badReg.status, 400); assert.equal(badReg.data.error, "invalid_redirect_uri");
  const reg = await client().req("POST", "/mcp/oauth/register", { client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] });
  assert.equal(reg.status, 201);
  const clientId = reg.data.client_id; const redirect = "https://claude.ai/api/mcp/auth_callback";

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", scope: "resumes", resource: "http://localhost:4540/mcp" });
  const az = await app.request(`/mcp/oauth/authorize?${q}`);
  assert.equal(az.status, 302);
  const consent = new URL(az.headers.get("location")!);
  assert.equal(consent.pathname, "/oauth/consent"); assert.equal(consent.searchParams.get("client_id"), clientId);
  assert.equal((await app.request(`/mcp/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(q), redirect_uri: "https://evil.example/cb" })}`)).status, 400);
  const noPkce = await app.request(`/mcp/oauth/authorize?${new URLSearchParams({ ...Object.fromEntries(q), code_challenge: "" })}`);
  assert.match(noPkce.headers.get("location")!, /error=invalid_request/);

  const { c, userId } = await signedIn();
  const params = Object.fromEntries(consent.searchParams);
  const info = await c.post("/api/mcp/oauth/request", params);
  assert.deepEqual([info.client_name, info.redirect_host, info.error], ["Claude", "claude.ai", null]);
  assert.equal((await client().req("POST", "/api/mcp/oauth/approve", { ...params, approve: true })).status, 401);
  const deny = await c.post("/api/mcp/oauth/approve", { ...params, approve: false });
  assert.match(deny.redirect, /error=access_denied&state=xyz/);
  const ok = await c.post("/api/mcp/oauth/approve", { ...params, approve: true });
  const back = new URL(ok.redirect);
  assert.equal(back.origin + back.pathname, redirect); assert.equal(back.searchParams.get("state"), "xyz");
  const code = back.searchParams.get("code")!;

  const token = (form: Record<string, string>) => app.request("/mcp/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
  const wrong = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, code_verifier: randomBytes(32).toString("base64url") });
  assert.equal(wrong.status, 400); assert.equal((await wrong.json()).error, "invalid_grant");
  const good = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier });
  assert.equal(good.status, 200);
  const tok = await good.json();
  assert.equal(tok.token_type, "Bearer"); assert.equal(tok.expires_in, 3600); assert.ok(tok.refresh_token);
  const call = await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: `Bearer ${tok.access_token}` });
  assert.equal(call.status, 200); assert.equal(call.data.result.tools.length, TOOLS.length);
  const me = await rpc("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_profile", arguments: {} } }, { authorization: `Bearer ${tok.access_token}` });
  assert.equal(me.data.result.isError, false);
  // Replaying the code fails and revokes what it issued.
  const replay = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier });
  assert.equal(replay.status, 400);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${tok.access_token}` })).status, 401);

  // Fresh grant → refresh rotation → revoke.
  const ok2 = await c.post("/api/mcp/oauth/approve", { ...params, approve: true });
  const t2 = await (await token({ grant_type: "authorization_code", code: new URL(ok2.redirect).searchParams.get("code")!, redirect_uri: redirect, client_id: clientId, code_verifier: verifier })).json();
  const conn = await c.get("/api/mcp/connection");
  assert.equal(conn.apps.length, 1); assert.equal(conn.apps[0].name, "Claude");
  const r1 = await (await token({ grant_type: "refresh_token", refresh_token: t2.refresh_token, client_id: clientId })).json();
  assert.ok(r1.access_token && r1.access_token !== t2.access_token);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${t2.access_token}` })).status, 401);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${r1.access_token}` })).status, 200);
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: t2.refresh_token, client_id: clientId })).status, 400);
  // Expired access token is rejected.
  run("UPDATE mcp_oauth_grants SET access_expires_at='2000-01-01T00:00:00.000Z' WHERE user_id=?", userId);
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${r1.access_token}` })).status, 401);
  const r2 = await (await token({ grant_type: "refresh_token", refresh_token: r1.refresh_token, client_id: clientId })).json();
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${r2.access_token}` })).status, 200);
  // Disconnect all assistants revokes OAuth grants too.
  await c.del("/api/mcp/connection");
  assert.equal((await rpc("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${r2.access_token}` })).status, 401);
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: r2.refresh_token, client_id: clientId })).status, 400);
  assert.equal((await token({ grant_type: "password", client_id: clientId })).status, 400);
});

test("MCP resume edit tools: templates, remove, reorder entries/sections, rewrite (never invents numbers)", { skip: !docsBuilt }, async () => {
  const { c, userId } = await signedIn();
  const { resume_id } = await c.post("/api/resume/save", { name: "MCP edits", data_json: sample(), template_id: 14 });
  const call = async (name: string, args: unknown) => (await callTool(name, args, { userId }))!;
  const find = async () => (await c.get(`/api/resume/find?resume_id=${resume_id}`)).data_json;
  const ok = (r: any) => { assert.equal(r.isError, false, r.content[0]?.text); return r.structuredContent as any; };

  // Explore templates + change the look.
  const all = ok(await call("list_templates", {}));
  assert.ok(all.templates.length >= 20 && all.templates.every((t: any) => typeof t.id === "number" && t.name && Array.isArray(t.tags) && typeof t.two_column === "boolean"));
  const ats = ok(await call("list_templates", { tag: "ats" }));
  assert.ok(ats.templates.length > 0 && ats.templates.length < all.templates.length);
  const simple = all.templates.find((t: any) => t.name === "Simple");
  const set = ok(await call("set_template", { resume_id, template_id: simple.id }));
  assert.deepEqual([set.template, set.name], ["simple", "Simple"]);
  assert.equal((await c.get(`/api/resume/find?resume_id=${resume_id}`)).template_id, simple.id);
  const badT = await call("set_template", { resume_id, template_id: 9999 });
  assert.equal(badT.isError, true); assert.match(badT.content[0]!.text, /Unknown template/);
  assert.match((await call("set_template", { resume_id: "res_nope", template_id: 1 })).content[0]!.text, /No resume with id/);
  const annotations = Object.fromEntries(toolList().map((t) => [t.name, t.annotations]));
  assert.equal(annotations.list_templates!.readOnlyHint, true); assert.equal(annotations.remove_resume_entry!.destructiveHint, true);

  // Reorder entries: Webly (1) first, then Tech Solutions (0).
  const re = ok(await call("reorder_entries", { resume_id, section_code: "work-experience", order: [1, 0] }));
  assert.equal(re.moved, true);
  let d = await find();
  assert.deepEqual([d.resume["work-experience-company-name_0"], d.resume["work-experience-company-name_1"]], ["Webly", "Tech Solutions Corp."]);
  assert.match(d.resume["work-experience-description_1"], /checkout/, "every field moves with its entry");
  for (const order of [[0], [0, 0], [0, 5]]) assert.match((await call("reorder_entries", { resume_id, section_code: "work-experience", order })).content[0]!.text, /exactly once/);
  assert.match((await call("reorder_entries", { resume_id, section_code: "summary", order: [0] })).content[0]!.text, /nothing to reorder/);

  // Reorder sections: listed codes first, the rest keep their order.
  const before = (await find()).sectionsOrder.map((s: any) => s.code);
  const rs = ok(await call("reorder_sections", { resume_id, order: ["skill", "education"] }));
  d = await find();
  assert.deepEqual(d.sectionsOrder.map((s: any) => s.code), ["personal-information", "skill", "education", ...before.filter((x: string) => !["personal-information", "skill", "education"].includes(x))], "contact stays first");
  assert.deepEqual(rs.sections_order.slice(0, 3), ["personal-information", "skill", "education"]);
  assert.match((await call("reorder_sections", { resume_id, order: ["nope"] })).content[0]!.text, /no section "nope"/);
  assert.match((await call("reorder_sections", { resume_id, order: ["skill", "skill"] })).content[0]!.text, /only once/);

  // Remove an entry: later entries move up and the count drops.
  const rm = ok(await call("remove_resume_entry", { resume_id, section_code: "skill", entry_index: 0 }));
  assert.deepEqual(rm.removed_fields.sort(), ["category", "values"]); assert.equal(rm.remaining, 1);
  d = await find();
  assert.equal(d.resume["skill-category_0"], "Frameworks"); assert.equal(d.resume["skill-category_1"], undefined); assert.equal(d.sectionsCount.skill, 1);
  assert.match((await call("remove_resume_entry", { resume_id, section_code: "skill", entry_index: 4 })).content[0]!.text, /doesn't exist/);
  assert.match((await call("remove_resume_entry", { resume_id, section_code: "made-up", entry_index: 0 })).content[0]!.text, /Unknown section/);

  // Rewrite for impact: entry 0 is rewritten; entry 1's rewrite adds a number the resume never had, so it's not saved.
  let prompt = "";
  mock.handler = (r) => {
    const text = r.messages.map((m: any) => String(m.content)).join("\n");
    if (!/rewrite resume text/i.test(text)) return null;
    prompt = text;
    return { content: JSON.stringify({ entries: [{ index: 0, html: "<ul><li>Owned the billing service end to end.</li><li>Moved services to AWS.</li></ul>" }, { index: 1, html: "<ul><li>Raised conversion by 95% with a new checkout.</li></ul>" }] }) };
  };
  try {
    const rw = ok(await call("rewrite_section", { resume_id, section_code: "work-experience", instruction: "lead with results" }));
    assert.match(prompt, /Never invent/); assert.match(prompt, /Instruction: lead with results/); assert.match(prompt, /Entry 0 \(Software Engineer · Webly\)/);
    assert.deepEqual(rw.rewritten.map((x: any) => x.entry_index), [0]);
    assert.equal(rw.skipped[0].entry_index, 1); assert.match(rw.skipped[0].reason, /95/);
    d = await find();
    assert.match(d.resume["work-experience-description_0"], /Owned the billing service/);
    assert.match(d.resume["work-experience-description_1"], /checkout, raising conversion by 12%/, "an invented metric is never saved");
    assert.equal(d.resume["work-experience-company-name_0"], "Webly", "other fields untouched");
    const one = ok(await call("rewrite_section", { resume_id, section_code: "work-experience", entry_index: 0 }));
    assert.deepEqual(one.rewritten.map((x: any) => x.entry_index), [0]); assert.doesNotMatch(prompt, /Entry 1/);
  } finally { mock.handler = null; }
  assert.match((await call("rewrite_section", { resume_id, section_code: "work-experience", entry_index: 9 })).content[0]!.text, /doesn't exist/);
  assert.match((await call("rewrite_section", { resume_id, section_code: "publication" })).content[0]!.text, /no "publication" section/);
});
