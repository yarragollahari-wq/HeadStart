import { createHash, timingSafeEqual } from "node:crypto";
import { all, get, insert, json, now, run, tx, update } from "../../lib/db.ts";
import { createToken } from "../../lib/auth.ts";
import { appUrl, newId, randomToken, sha256 } from "../../lib/util.ts";

/**
 * Minimal OAuth 2.1 authorization server for MCP connectors (Claude, ChatGPT, Cursor):
 * RFC 8414 metadata, RFC 9728 protected-resource metadata, RFC 7591 dynamic client registration,
 * authorization code + PKCE (S256 only), refresh-token rotation, revocation. Access tokens are
 * api_tokens rows of kind "mcp_oauth" (so the shared bearer middleware resolves them) with a 1 h expiry.
 */
export const ACCESS_TTL_S = 3600;
const REFRESH_TTL_MS = 30 * 864e5;
const CODE_TTL_MS = 10 * 60_000;
export const SCOPE = "resumes";
export const base = () => appUrl();
export const mcpUrl = () => `${base()}/mcp`;
export const webOrigin = () => (process.env.WEB_URL ?? appUrl()).replace(/\/$/, "");

export const authServerMetadata = () => ({
  issuer: base(),
  authorization_endpoint: `${base()}/mcp/oauth/authorize`,
  token_endpoint: `${base()}/mcp/oauth/token`,
  registration_endpoint: `${base()}/mcp/oauth/register`,
  revocation_endpoint: `${base()}/mcp/oauth/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
  scopes_supported: [SCOPE],
  service_documentation: `${webOrigin()}/dashboard/settings?tab=mcp-server`,
});
export const resourceMetadata = () => ({
  resource: mcpUrl(), authorization_servers: [base()], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: `${process.env.BRAND_NAME ?? "Headstart"} resumes`,
});

export class OAuthError extends Error {
  error: string; status: number;
  constructor(error: string, description: string, status = 400) { super(description); this.error = error; this.status = status; }
}

/** https anywhere; http only on loopback; private-use schemes (cursor://, vscode://) for native apps. */
export function validRedirectUri(u: string): boolean {
  let x: URL; try { x = new URL(u); } catch { return false; }
  if (x.hash) return false;
  if (x.protocol === "https:") return true;
  if (x.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(x.hostname);
  return /^[a-z][a-z0-9+.-]*\.?[a-z0-9+.-]*:$/.test(x.protocol) && !["javascript:", "data:", "file:", "vbscript:", "blob:", "about:"].includes(x.protocol);
}

export function registerClient(b: any) {
  const uris: unknown = b?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && u.length < 2000 && validRedirectUri(u))) throw new OAuthError("invalid_redirect_uri", "redirect_uris must be https URLs, loopback http URLs or app schemes.");
  const method = b?.token_endpoint_auth_method ?? "none";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(method)) throw new OAuthError("invalid_client_metadata", "Unsupported token_endpoint_auth_method.");
  const gt: string[] = b?.grant_types ?? ["authorization_code", "refresh_token"];
  if (!Array.isArray(gt) || gt.some((g) => !["authorization_code", "refresh_token"].includes(g))) throw new OAuthError("invalid_client_metadata", "Unsupported grant_types.");
  const client_id = `mcpc_${randomToken(16)}`;
  const secret = method === "none" ? null : `mcps_${randomToken(32)}`;
  const name = String(b?.client_name ?? "AI assistant").slice(0, 100);
  insert("mcp_oauth_clients", { client_id, client_secret_hash: secret ? sha256(secret) : null, client_name: name, redirect_uris: uris, token_endpoint_auth_method: method, created_at: now() });
  return {
    client_id, ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}), client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name, redirect_uris: uris, token_endpoint_auth_method: method, grant_types: gt, response_types: ["code"], scope: SCOPE,
  };
}
export const getClient = (id: string) => {
  const c = get<any>("SELECT * FROM mcp_oauth_clients WHERE client_id=?", id);
  return c ? { ...c, redirect_uris: json<string[]>(c.redirect_uris, []) } : undefined;
};

export type AuthorizeParams = { response_type: string; client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; state?: string; scope?: string; resource?: string };
/** Errors that must not redirect (unknown client / redirect) throw; others come back as a redirect error. */
export function checkAuthorize(p: Partial<AuthorizeParams>): { client: any; redirectError?: string } {
  const client = p.client_id ? getClient(p.client_id) : undefined;
  if (!client) throw new OAuthError("invalid_client", "This app isn't registered. Remove the connector and add it again.");
  const uris: string[] = client.redirect_uris;
  if (!p.redirect_uri ? uris.length !== 1 : !uris.includes(p.redirect_uri)) throw new OAuthError("invalid_request", "The redirect address doesn't match the app's registration.");
  if (p.response_type !== "code") return { client, redirectError: "unsupported_response_type" };
  if (!p.code_challenge || p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return { client, redirectError: "invalid_request" };
  if (p.scope && !p.scope.split(/\s+/).every((s) => s === SCOPE || s === "")) return { client, redirectError: "invalid_scope" };
  return { client };
}
export function redirectWith(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.toString();
}

export function issueCode(userId: string, p: AuthorizeParams): string {
  const code = randomToken(32);
  const client = getClient(p.client_id)!;
  insert("mcp_oauth_codes", { code_hash: sha256(code), client_id: p.client_id, user_id: userId, redirect_uri: p.redirect_uri || client.redirect_uris[0], code_challenge: p.code_challenge, scope: SCOPE, resource: p.resource ?? null, expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(), created_at: now() });
  return code;
}

const s256 = (v: string) => createHash("sha256").update(v).digest("base64url");
function eq(a: string, b: string) { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }

function clientAuth(form: Record<string, string>, authz: string | undefined) {
  let id = form.client_id; let secret = form.client_secret;
  const basic = authz?.match(/^Basic\s+(.+)$/i)?.[1];
  if (basic) { const [u, s] = Buffer.from(basic, "base64").toString("utf8").split(":"); id = decodeURIComponent(u ?? ""); secret = decodeURIComponent(s ?? ""); }
  const client = id ? getClient(id) : undefined;
  if (!client) throw new OAuthError("invalid_client", "Unknown client.", 401);
  if (client.token_endpoint_auth_method !== "none" && (!secret || !eq(sha256(secret), client.client_secret_hash ?? ""))) throw new OAuthError("invalid_client", "Client authentication failed.", 401);
  return client;
}

function mint(client: any, userId: string, grantId: string | null, codeHash: string | null) {
  const { id: tokenId, token } = createToken(userId, "mcp_oauth", client.client_name);
  const refresh = `mcpr_${randomToken(32)}`;
  const accessExp = new Date(Date.now() + ACCESS_TTL_S * 1000).toISOString();
  if (grantId) update("mcp_oauth_grants", { id: grantId }, { access_token_id: tokenId, access_expires_at: accessExp, refresh_hash: sha256(refresh), refresh_expires_at: new Date(Date.now() + REFRESH_TTL_MS).toISOString() });
  else insert("mcp_oauth_grants", { id: newId("mog"), client_id: client.client_id, user_id: userId, code_hash: codeHash, access_token_id: tokenId, access_expires_at: accessExp, refresh_hash: sha256(refresh), refresh_expires_at: new Date(Date.now() + REFRESH_TTL_MS).toISOString(), scope: SCOPE, created_at: now() });
  return { access_token: token, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: refresh, scope: SCOPE };
}
const revokeToken = (tokenId: string | null) => { if (tokenId) run("UPDATE api_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL", now(), tokenId); };

export function tokenGrant(form: Record<string, string>, authz?: string) {
  const client = clientAuth(form, authz);
  if (form.grant_type === "authorization_code") {
    if (!form.code || !form.code_verifier) throw new OAuthError("invalid_request", "code and code_verifier are required.");
    const hash = sha256(form.code);
    const used = get<any>("SELECT used_at FROM mcp_oauth_codes WHERE code_hash=? AND client_id=?", hash, client.client_id);
    if (used?.used_at) {
      // Code replay: revoke everything issued from it (RFC 6749 §4.1.2), outside the failing transaction.
      for (const g of all<any>("SELECT * FROM mcp_oauth_grants WHERE code_hash=?", hash)) { revokeToken(g.access_token_id); update("mcp_oauth_grants", { id: g.id }, { revoked_at: now() }); }
      throw new OAuthError("invalid_grant", "That sign-in code was already used.");
    }
    return tx(() => {
      const row = get<any>("SELECT * FROM mcp_oauth_codes WHERE code_hash=?", hash);
      if (!row || row.client_id !== client.client_id) throw new OAuthError("invalid_grant", "That sign-in code isn't valid.");
      if (row.used_at) {
        // Code replay: revoke everything issued from it (RFC 6749 §4.1.2).
        for (const g of all<any>("SELECT * FROM mcp_oauth_grants WHERE code_hash=?", hash)) { revokeToken(g.access_token_id); update("mcp_oauth_grants", { id: g.id }, { revoked_at: now() }); }
        throw new OAuthError("invalid_grant", "That sign-in code was already used.");
      }
      if (row.expires_at < now()) throw new OAuthError("invalid_grant", "That sign-in code has expired. Sign in again.");
      if (form.redirect_uri && form.redirect_uri !== row.redirect_uri) throw new OAuthError("invalid_grant", "redirect_uri doesn't match.");
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(form.code_verifier) || !eq(s256(form.code_verifier), row.code_challenge)) throw new OAuthError("invalid_grant", "PKCE verification failed.");
      update("mcp_oauth_codes", { code_hash: hash }, { used_at: now() });
      return mint(client, row.user_id, null, hash);
    });
  }
  if (form.grant_type === "refresh_token") {
    if (!form.refresh_token) throw new OAuthError("invalid_request", "refresh_token is required.");
    return tx(() => {
      const g = get<any>("SELECT * FROM mcp_oauth_grants WHERE refresh_hash=?", sha256(form.refresh_token!));
      if (!g || g.client_id !== client.client_id || g.revoked_at || g.refresh_expires_at < now()) throw new OAuthError("invalid_grant", "Sign in again to reconnect.");
      if (!get("SELECT 1 FROM users WHERE id=? AND disabled_at IS NULL", g.user_id)) throw new OAuthError("invalid_grant", "Sign in again to reconnect.");
      revokeToken(g.access_token_id);
      return mint(client, g.user_id, g.id, null);
    });
  }
  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

export function revoke(form: Record<string, string>, authz?: string) {
  const client = clientAuth(form, authz);
  const t = form.token ?? "";
  const g = get<any>("SELECT * FROM mcp_oauth_grants WHERE client_id=? AND (refresh_hash=? OR access_token_id=(SELECT id FROM api_tokens WHERE token_hash=?))", client.client_id, sha256(t), sha256(t));
  if (g) { revokeToken(g.access_token_id); update("mcp_oauth_grants", { id: g.id }, { revoked_at: now() }); }
}

/** An OAuth access token is valid only until its grant's expiry and while the grant isn't revoked. */
export function oauthTokenValid(tokenId: string): boolean {
  const g = get<any>("SELECT * FROM mcp_oauth_grants WHERE access_token_id=?", tokenId);
  return !!g && !g.revoked_at && g.access_expires_at > now();
}

/** "Disconnect all assistants": revoke every OAuth grant for the user. */
export function revokeAllGrants(userId: string) {
  for (const g of all<any>("SELECT * FROM mcp_oauth_grants WHERE user_id=? AND revoked_at IS NULL", userId)) { revokeToken(g.access_token_id); update("mcp_oauth_grants", { id: g.id }, { revoked_at: now() }); }
}
export const activeGrants = (userId: string) => all<any>("SELECT g.id, c.client_name, g.created_at, t.last_used_at FROM mcp_oauth_grants g JOIN mcp_oauth_clients c ON c.client_id=g.client_id LEFT JOIN api_tokens t ON t.id=g.access_token_id WHERE g.user_id=? AND g.revoked_at IS NULL AND g.refresh_expires_at>? ORDER BY g.created_at DESC", userId, now());
