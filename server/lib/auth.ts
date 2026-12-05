import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { get, insert, now, run } from "./db.ts";
import { ApiError, forbidden } from "./http.ts";
import { newId, randomToken, sha256 } from "./util.ts";

export type User = {
  id: string; email: string; name: string; avatar_url: string | null; role: "user" | "admin"; plan: string;
  onboarding_step: string; onboarding_completed_at: string | null; prefs: string; referral_code: string | null; created_at: string;
};
export type Auth = { kind: "session" | "token"; user: User; sessionId?: string; tokenId?: string; scopes: string[] };
declare module "hono" { interface ContextVariableMap { auth: Auth | null } }

export const COOKIE = "hs_session";
const SESSION_DAYS = 30;

export function createSession(c: Context, userId: string): string {
  const token = randomToken();
  const id = newId("ses");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  insert("sessions", { id, user_id: userId, token_hash: sha256(token), ip: c.req.header("x-forwarded-for") ?? null, user_agent: c.req.header("user-agent") ?? null, created_at: now(), expires_at: expires.toISOString() });
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", expires, secure: (process.env.APP_URL ?? "").startsWith("https") });
  return id;
}
export function destroySession(c: Context): void {
  const t = getCookie(c, COOKIE);
  if (t) run("DELETE FROM sessions WHERE token_hash=?", sha256(t));
  deleteCookie(c, COOKIE, { path: "/" });
}

/** Resolves a browser session cookie or a Bearer token (MCP link / OAuth / extension). Never rejects. */
export const authenticate: MiddlewareHandler = async (c, next) => {
  c.set("auth", null);
  const bearer = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (bearer) {
    const t = get<any>("SELECT * FROM api_tokens WHERE token_hash=? AND revoked_at IS NULL", sha256(bearer));
    const user = t && get<User>("SELECT * FROM users WHERE id=? AND disabled_at IS NULL", t.user_id);
    if (user) { run("UPDATE api_tokens SET last_used_at=? WHERE id=?", now(), t.id); c.set("auth", { kind: "token", user, tokenId: t.id, scopes: JSON.parse(t.scopes) }); }
  } else {
    const token = getCookie(c, COOKIE);
    const s = token && get<any>("SELECT * FROM sessions WHERE token_hash=? AND expires_at>?", sha256(token), now());
    const user = s && get<User>("SELECT * FROM users WHERE id=? AND disabled_at IS NULL", s.user_id);
    if (user) c.set("auth", { kind: "session", user, sessionId: s.id, scopes: ["*"] });
  }
  await next();
};
export function requireUser(c: Context): User {
  const a = c.get("auth");
  if (!a) throw new ApiError(401, "Sign in to continue", { code: "unauthenticated" });
  return a.user;
}
export function requireAdmin(c: Context): User {
  const u = requireUser(c);
  if (u.role !== "admin") throw forbidden("Only agency admins can do this");
  return u;
}
/** Create a long-lived bearer token; returns the plain token once. */
export function createToken(userId: string, kind: string, name = ""): { id: string; token: string } {
  const token = `hs_${randomToken(24)}`;
  const id = newId("tok");
  insert("api_tokens", { id, user_id: userId, kind, name, token_hash: sha256(token), token_hint: token.slice(-4), created_at: now() });
  return { id, token };
}
