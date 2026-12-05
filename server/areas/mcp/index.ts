import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { Area } from "../../areas.ts";
import { get, now, run, insert, all } from "../../lib/db.ts";
import { createToken, requireUser, type User } from "../../lib/auth.ts";
import { body, notFound } from "../../lib/http.ts";
import { getFile, readFileBytes } from "../../lib/files.ts";
import { decrypt, encrypt, sha256 } from "../../lib/util.ts";
import { callTool, readDownloadToken, toolList } from "./tools.ts";
import {
  activeGrants, authServerMetadata, checkAuthorize, issueCode, mcpUrl, OAuthError, oauthTokenValid, redirectWith, registerClient, resourceMetadata,
  revoke, revokeAllGrants, tokenGrant, webOrigin, base, type AuthorizeParams,
} from "./oauth.ts";

/**
 * MCP Server (spec 05 §3): the settings API, a Streamable HTTP MCP endpoint (JSON-RPC 2.0, JSON responses,
 * no server-initiated stream) at /mcp and /c/{key}/mcp, and the OAuth endpoints for connectors.
 */
export const SERVER_KEY = (process.env.BRAND_NAME ?? "Headstart").toLowerCase().replace(/[^a-z0-9]+/g, "-");
export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const LINK_NAME = `${process.env.BRAND_NAME ?? "Headstart"} MCP`;

// ---------- settings API ----------
const capabilityUrl = (key: string) => `${base()}/c/${key}/mcp`;
const connectFor = (url: string) => ({ mcp_json: { mcpServers: { [SERVER_KEY]: { type: "http", url } } }, claude_code_command: `claude mcp add --transport http ${SERVER_KEY} ${url}` });
function connection(userId: string) {
  const l = get<any>("SELECT l.*, t.last_used_at, t.revoked_at FROM mcp_links l JOIN api_tokens t ON t.id=l.token_id WHERE l.user_id=?", userId);
  const apps = activeGrants(userId).map((g) => ({ id: g.id, name: g.client_name, created_at: g.created_at, last_used_at: g.last_used_at }));
  if (!l || l.revoked_at) return { connected: false, mcp_url: mcpUrl(), apps };
  let key: string | null = null;
  try { key = l.key_encrypted ? decrypt(l.key_encrypted) : null; } catch { key = null; }
  return {
    connected: true, mcp_url: mcpUrl(), apps,
    key: { key_prefix: l.key_prefix, name: l.name, created_at: l.created_at, last_used_at: l.last_used_at ?? null },
    key_available: !!key,
    ...(key ? { api_key: key, capability_url: capabilityUrl(key), connect: connectFor(capabilityUrl(key)) } : {}),
  };
}
const api = new Hono();
api.get("/connection", (c) => c.json(connection(requireUser(c).id)));
api.post("/connection", (c) => {
  const u = requireUser(c);
  const prev = get<any>("SELECT token_id FROM mcp_links WHERE user_id=?", u.id);
  if (prev) run("UPDATE api_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL", now(), prev.token_id);
  const { id, token } = createToken(u.id, "mcp_link", LINK_NAME);
  run("DELETE FROM mcp_links WHERE user_id=?", u.id);
  insert("mcp_links", { user_id: u.id, token_id: id, key_prefix: token.slice(0, 8), key_encrypted: encrypt(token), name: LINK_NAME, created_at: now() });
  const url = capabilityUrl(token);
  return c.json({ key_prefix: token.slice(0, 8), mcp_url: mcpUrl(), api_key: token, capability_url: url, connect: connectFor(url), rotated: !!prev });
});
api.delete("/connection", (c) => {
  const u = requireUser(c);
  const prev = get<any>("SELECT token_id FROM mcp_links WHERE user_id=?", u.id);
  if (prev) run("UPDATE api_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL", now(), prev.token_id);
  run("DELETE FROM mcp_links WHERE user_id=?", u.id);
  revokeAllGrants(u.id);
  run("UPDATE api_tokens SET revoked_at=? WHERE user_id=? AND kind LIKE 'mcp_%' AND revoked_at IS NULL", now(), u.id);
  return c.json({ connected: false, mcp_url: mcpUrl() });
});

// OAuth consent (the SPA page /oauth/consent calls these with the session cookie).
const AuthZ = z.object({ response_type: z.string().default("code"), client_id: z.string().max(100), redirect_uri: z.string().max(2000).default(""), code_challenge: z.string().max(200).default(""), code_challenge_method: z.string().max(10).default(""), state: z.string().max(2000).optional(), scope: z.string().max(200).optional(), resource: z.string().max(2000).optional() });
api.post("/oauth/request", async (c) => {
  requireUser(c);
  const p = await body(c, AuthZ);
  try {
    const { client, redirectError } = checkAuthorize(p);
    const uri = p.redirect_uri || client.redirect_uris[0];
    return c.json({ client_name: client.client_name, redirect_host: safeHost(uri), error: redirectError ?? null });
  } catch (e) { if (e instanceof OAuthError) return c.json({ error: e.error, error_description: e.message }, 400); throw e; }
});
api.post("/oauth/approve", async (c) => {
  const u = requireUser(c);
  const p = await body(c, AuthZ.extend({ approve: z.boolean() }));
  try {
    const { client, redirectError } = checkAuthorize(p);
    const uri = p.redirect_uri || client.redirect_uris[0];
    if (redirectError) return c.json({ redirect: redirectWith(uri, { error: redirectError, state: p.state, iss: base() }) });
    if (!p.approve) return c.json({ redirect: redirectWith(uri, { error: "access_denied", state: p.state, iss: base() }) });
    const code = issueCode(u.id, p as AuthorizeParams);
    return c.json({ redirect: redirectWith(uri, { code, state: p.state, iss: base() }) });
  } catch (e) { if (e instanceof OAuthError) return c.json({ error: e.error, error_description: e.message }, 400); throw e; }
});
api.delete("/apps/:id", (c) => {
  const u = requireUser(c);
  const g = get<any>("SELECT * FROM mcp_oauth_grants WHERE id=? AND user_id=?", c.req.param("id"), u.id);
  if (!g) throw notFound("Connection");
  run("UPDATE mcp_oauth_grants SET revoked_at=? WHERE id=?", now(), g.id);
  if (g.access_token_id) run("UPDATE api_tokens SET revoked_at=? WHERE id=?", now(), g.access_token_id);
  return c.json({ ok: true });
});
const safeHost = (u: string) => { try { const x = new URL(u); return x.host || x.protocol.replace(":", ""); } catch { return ""; } };

// ---------- JSON-RPC ----------
type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
const rpcError = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const INSTRUCTIONS = `Tools for the user's ${process.env.BRAND_NAME ?? "Headstart"} resumes. Start with list_resumes to find a resume_id. Tailoring makes a copy (the original stays untouched); edits change only the entry you name. Never invent experience the user hasn't written.`;

async function handleRpc(m: Rpc, user: User): Promise<object | null> {
  const isNotification = m.id === undefined;
  if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return isNotification ? null : rpcError(m?.id, -32600, "Invalid Request");
  if (m.method.startsWith("notifications/")) return null;
  const ok = (result: object) => (isNotification ? null : { jsonrpc: "2.0", id: m.id, result });
  switch (m.method) {
    case "initialize": {
      const asked = String(m.params?.protocolVersion ?? "");
      return ok({
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[1],
        capabilities: { tools: { listChanged: false }, resources: {}, prompts: {} },
        serverInfo: { name: SERVER_KEY, title: `${process.env.BRAND_NAME ?? "Headstart"} resumes`, version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: toolList() });
    case "tools/call": {
      const name = m.params?.name;
      if (typeof name !== "string") return rpcError(m.id, -32602, "Missing tool name");
      const res = await callTool(name, m.params?.arguments ?? {}, { userId: user.id });
      if (!res) return rpcError(m.id, -32602, `Unknown tool: ${name}`);
      return ok(res);
    }
    case "resources/list": return ok({ resources: [] });
    case "resources/templates/list": return ok({ resourceTemplates: [] });
    case "prompts/list": return ok({ prompts: [] });
    case "logging/setLevel": return ok({});
    default: return isNotification ? null : rpcError(m.id, -32601, `Method not found: ${m.method}`);
  }
}

function unauthorized(c: Context, invalid: boolean) {
  c.header("WWW-Authenticate", `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource/mcp"${invalid ? `, error="invalid_token", error_description="The access token is invalid or expired"` : ""}, scope="resumes"`);
  return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Sign in to connect your resumes." } }, 401);
}
/** Resolve the MCP caller: a capability-link key in the path, or a bearer token of an MCP kind. */
function mcpUser(c: Context): User | "invalid" | null {
  const key = c.req.param("key");
  if (key) {
    const t = get<any>("SELECT * FROM api_tokens WHERE token_hash=? AND kind='mcp_link' AND revoked_at IS NULL", sha256(key));
    const u = t && get<User>("SELECT * FROM users WHERE id=? AND disabled_at IS NULL", t.user_id);
    if (!u) return "invalid";
    run("UPDATE api_tokens SET last_used_at=? WHERE id=?", now(), t.id);
    return u;
  }
  const a = c.get("auth");
  const presented = /^Bearer\s+/i.test(c.req.header("authorization") ?? "");
  if (!a || a.kind !== "token") return presented ? "invalid" : null;
  const t = get<any>("SELECT kind FROM api_tokens WHERE id=?", a.tokenId);
  if (t?.kind === "mcp_link") return a.user;
  if (t?.kind === "mcp_oauth") return oauthTokenValid(a.tokenId!) ? a.user : "invalid";
  return "invalid";
}
async function mcpPost(c: Context) {
  const u = mcpUser(c);
  if (!u || u === "invalid") return unauthorized(c, u === "invalid");
  let payload: unknown;
  try { payload = await c.req.json(); } catch { return c.json(rpcError(null, -32700, "Parse error"), 400); }
  const batch = Array.isArray(payload);
  const msgs = (batch ? payload : [payload]) as Rpc[];
  if (!msgs.length) return c.json(rpcError(null, -32600, "Invalid Request"), 400);
  const out = (await Promise.all(msgs.map((m) => handleRpc(m, u).catch((e) => rpcError(m?.id, -32603, e?.message ?? "Internal error"))))).filter(Boolean);
  if (msgs.some((m) => m?.method === "initialize")) c.header("Mcp-Session-Id", `mcs_${sha256(`${u.id}:${Date.now()}:${Math.random()}`).slice(0, 32)}`);
  if (!out.length) return c.body(null, 202);
  return c.json(batch ? out : out[0]);
}
const noStream = (c: Context) => { c.header("Allow", "POST"); return c.json(rpcError(null, -32000, "This server answers over POST only (no event stream)."), 405); };

// ---------- OAuth HTTP ----------
async function formOf(c: Context): Promise<Record<string, string>> {
  const ct = c.req.header("content-type") ?? "";
  if (ct.includes("application/json")) { const j = await c.req.json().catch(() => ({})); return Object.fromEntries(Object.entries(j ?? {}).map(([k, v]) => [k, String(v)])); }
  const f = await c.req.parseBody().catch(() => ({}));
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)]));
}
const oauthFail = (c: Context, e: unknown) => {
  if (e instanceof OAuthError) { c.header("Cache-Control", "no-store"); return c.json({ error: e.error, error_description: e.message }, e.status as 400 | 401); }
  throw e;
};
const errorPage = (title: string, msg: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;color:#101828"><h1 style="font-size:20px">${title}</h1><p style="color:#5d6474">${msg.replace(/</g, "&lt;")}</p></body>`;

export const area: Area = {
  name: "mcp",
  mount(app: Hono) {
    const open = cors({ origin: "*", allowMethods: ["GET", "POST", "DELETE", "OPTIONS"], allowHeaders: ["authorization", "content-type", "mcp-protocol-version", "mcp-session-id", "last-event-id"], exposeHeaders: ["mcp-session-id", "www-authenticate"], maxAge: 86400 });
    for (const p of ["/mcp", "/mcp/*", "/c/*", "/.well-known/*"]) app.use(p, open);
    app.route("/api/mcp", api);

    app.get("/.well-known/oauth-protected-resource", (c) => c.json(resourceMetadata()));
    app.get("/.well-known/oauth-protected-resource/*", (c) => c.json(resourceMetadata()));
    app.get("/.well-known/oauth-authorization-server", (c) => c.json(authServerMetadata()));
    app.get("/.well-known/oauth-authorization-server/*", (c) => c.json(authServerMetadata()));
    app.get("/.well-known/openid-configuration", (c) => c.json(authServerMetadata()));

    app.post("/mcp/oauth/register", async (c) => {
      try { return c.json(registerClient(await c.req.json().catch(() => ({}))), 201); } catch (e) { return oauthFail(c, e); }
    });
    app.get("/mcp/oauth/authorize", (c) => {
      const p = c.req.query() as Partial<AuthorizeParams>;
      try {
        const { client, redirectError } = checkAuthorize(p);
        const uri = p.redirect_uri || client.redirect_uris[0];
        if (redirectError) return c.redirect(redirectWith(uri, { error: redirectError, state: p.state, iss: base() }));
        const qs = new URLSearchParams(Object.entries(p).filter(([, v]) => typeof v === "string") as [string, string][]);
        return c.redirect(`${webOrigin()}/oauth/consent?${qs}`);
      } catch (e) {
        if (e instanceof OAuthError) return c.html(errorPage("This connection can't continue", e.message), 400);
        throw e;
      }
    });
    app.post("/mcp/oauth/token", async (c) => {
      c.header("Cache-Control", "no-store"); c.header("Pragma", "no-cache");
      try { return c.json(tokenGrant(await formOf(c), c.req.header("authorization"))); } catch (e) { return oauthFail(c, e); }
    });
    app.post("/mcp/oauth/revoke", async (c) => {
      try { revoke(await formOf(c), c.req.header("authorization")); return c.body(null, 200); } catch (e) { return oauthFail(c, e); }
    });
    app.get("/mcp/download/:token", (c) => {
      const id = readDownloadToken(c.req.param("token"));
      const f = id ? getFile(id) : undefined;
      if (!f) return c.html(errorPage("This link has expired", "Ask your assistant to export the PDF again."), 404);
      return new Response(new Uint8Array(readFileBytes(f)), { headers: { "content-type": f.mime, "content-disposition": `attachment; filename="${encodeURIComponent(f.filename)}"`, "cache-control": "private, no-store" } });
    });

    app.post("/mcp", mcpPost);
    app.get("/mcp", noStream);
    app.delete("/mcp", (c) => c.body(null, 204));
    app.post("/c/:key/mcp", mcpPost);
    app.get("/c/:key/mcp", noStream);
    app.delete("/c/:key/mcp", (c) => c.body(null, 204));
  },
};
export { all };
