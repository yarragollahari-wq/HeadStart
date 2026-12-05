/**
 * Inbox connection for verification codes (spec 02 §2.5, §3.6.1, §4.8). Read-only, nothing kept: we look for the
 * code an employer's board just emailed, use it, and let the message go.
 *  - IMAP with an app password (imapflow) works everywhere today.
 *  - Gmail / Outlook OAuth when GOOGLE_CLIENT_ID+GOOGLE_CLIENT_SECRET / MS_CLIENT_ID+MS_CLIENT_SECRET are set.
 */
import { get, now, run } from "../../lib/db.ts";
import { ApiError } from "../../lib/http.ts";
import { appUrl, decrypt, encrypt, randomToken } from "../../lib/util.ts";

export type Provider = "imap" | "gmail" | "outlook";
export type InboxMessage = { from: string; subject: string; date: Date; text: string };
type Secret = { host?: string; port?: number; user?: string; pass?: string; access_token?: string; refresh_token?: string; expires_at?: number };

export const oauthAvailable = () => ({ gmail: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET), outlook: !!(process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET) });
const row = (userId: string) => get<any>("SELECT * FROM apply_inbox WHERE user_id=?", userId);
const secretOf = (r: any): Secret => { try { return r?.secret ? JSON.parse(decrypt(r.secret)) : {}; } catch { return {}; } };
const saveRow = (userId: string, p: { provider: Provider; address?: string | null; status: string; secret?: Secret | null; oauth_state?: string | null; redirect_url?: string | null; last_error?: string | null }) => {
  const t = now();
  run(`INSERT INTO apply_inbox (user_id, provider, address, status, secret, oauth_state, redirect_url, last_error, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET provider=excluded.provider, address=COALESCE(excluded.address, address), status=excluded.status, secret=COALESCE(excluded.secret, secret), oauth_state=excluded.oauth_state, redirect_url=excluded.redirect_url, last_error=excluded.last_error, updated_at=excluded.updated_at`,
  userId, p.provider, p.address ?? null, p.status, p.secret ? encrypt(JSON.stringify(p.secret)) : null, p.oauth_state ?? null, p.redirect_url ?? null, p.last_error ?? null, t, t);
};

export function inboxState(userId: string) {
  const r = row(userId); const oa = oauthAvailable();
  const providers = (["gmail", "outlook"] as const).filter((p) => oa[p]);
  const status = !r || r.status === "pending" ? "absent" : r.status === "active" ? "active" : "unverified";
  return { connection_status: status as "absent" | "active" | "unverified", provider: r && status !== "absent" ? (r.provider === "imap" ? guessProvider(r.address) : r.provider) : undefined, method: r?.provider ?? null, address: r?.address ?? undefined, providers, available: true, imap: true };
}
const guessProvider = (addr?: string | null) => (/@(gmail|googlemail)\.com$/i.test(addr ?? "") ? "gmail" : /@(outlook|hotmail|live|msn)\.com$/i.test(addr ?? "") ? "outlook" : "imap");
export const isConnected = (userId: string) => row(userId)?.status === "active";

const IMAP_HOSTS: [RegExp, string][] = [[/@(gmail|googlemail)\.com$/i, "imap.gmail.com"], [/@(outlook|hotmail|live|msn)\.com$/i, "outlook.office365.com"], [/@(yahoo|ymail)\./i, "imap.mail.yahoo.com"], [/@(icloud|me|mac)\.com$/i, "imap.mail.me.com"], [/@(aol)\.com$/i, "imap.aol.com"], [/@(fastmail)\./i, "imap.fastmail.com"], [/@(zoho)\./i, "imap.zoho.com"]];
export const imapHostFor = (address: string) => IMAP_HOSTS.find(([re]) => re.test(address))?.[1] ?? `imap.${address.split("@")[1] ?? ""}`;

/** Test seam: tests replace the mailbox reader instead of talking to a real server. */
let readerOverride: ((userId: string, since: Date) => Promise<InboxMessage[]>) | null = null;
export const setInboxReader = (fn: typeof readerOverride) => { readerOverride = fn; };
let imapVerifier: ((s: Secret) => Promise<void>) | null = null;
export const setImapVerifier = (fn: typeof imapVerifier) => { imapVerifier = fn; };

async function imapRead(s: Secret, since: Date, limit = 25): Promise<InboxMessage[]> {
  const { ImapFlow } = await import("imapflow");
  const { simpleParser } = await import("mailparser");
  const client = new ImapFlow({ host: s.host!, port: s.port ?? 993, secure: (s.port ?? 993) === 993, auth: { user: s.user!, pass: s.pass! }, logger: false, socketTimeout: 20_000 } as any);
  await client.connect();
  const out: InboxMessage[] = [];
  try {
    const lock = await client.getMailboxLock("INBOX", { readOnly: true } as any);
    try {
      const uids = ((await client.search({ since: new Date(since.getTime() - 86_400_000) }, { uid: true })) || []) as number[];
      for (const uid of uids.slice(-limit)) {
        const m: any = await client.fetchOne(String(uid), { source: true, envelope: true, internalDate: true }, { uid: true });
        if (!m?.source) continue;
        const date = new Date(m.internalDate ?? m.envelope?.date ?? 0);
        if (date < since) continue;
        const p: any = await simpleParser(m.source);
        out.push({ from: p.from?.text ?? "", subject: p.subject ?? "", date, text: `${p.text ?? ""}\n${String(p.html || "").replace(/<[^>]+>/g, " ")}` });
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  return out;
}
async function verifyImap(s: Secret) {
  if (imapVerifier) return imapVerifier(s);
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host: s.host!, port: s.port ?? 993, secure: (s.port ?? 993) === 993, auth: { user: s.user!, pass: s.pass! }, logger: false, socketTimeout: 20_000 } as any);
  await client.connect(); await client.mailboxOpen("INBOX", { readOnly: true } as any); await client.logout().catch(() => {});
}

// ---------- OAuth (Gmail / Outlook) ----------
const callbackUrl = (p: "gmail" | "outlook") => `${appUrl()}/api/autoapply-mail/oauth/${p}/callback`;
export function oauthUrl(userId: string, provider: "gmail" | "outlook", redirectUrl: string): string {
  const state = randomToken(18);
  saveRow(userId, { provider, status: row(userId)?.status === "active" && row(userId)?.provider === provider ? "active" : "pending", oauth_state: state, redirect_url: redirectUrl });
  if (provider === "gmail") {
    const q = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: callbackUrl("gmail"), response_type: "code", access_type: "offline", prompt: "consent", include_granted_scopes: "true", scope: "https://www.googleapis.com/auth/gmail.readonly email", state });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }
  const q = new URLSearchParams({ client_id: process.env.MS_CLIENT_ID!, redirect_uri: callbackUrl("outlook"), response_type: "code", response_mode: "query", scope: "offline_access Mail.Read User.Read", state });
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${q}`;
}
async function tokenRequest(provider: "gmail" | "outlook", params: Record<string, string>) {
  const url = provider === "gmail" ? "https://oauth2.googleapis.com/token" : "https://login.microsoftonline.com/common/oauth2/v2.0/token";
  const creds = provider === "gmail" ? { client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET! } : { client_id: process.env.MS_CLIENT_ID!, client_secret: process.env.MS_CLIENT_SECRET! };
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...creds, ...params }) });
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new ApiError(400, "We couldn't confirm the connection. Try connecting again.", { code: "oauth_failed" });
  return { access_token: d.access_token as string, refresh_token: d.refresh_token as string | undefined, expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000 };
}
/** OAuth redirect target: exchange the code, then send the browser back to where it came from. */
export async function oauthCallback(provider: "gmail" | "outlook", code: string, state: string): Promise<string> {
  const r = get<any>("SELECT * FROM apply_inbox WHERE oauth_state=? AND provider=?", state, provider);
  if (!r) throw new ApiError(400, "This sign-in link has expired. Try connecting again.", { code: "oauth_state" });
  const tok = await tokenRequest(provider, { grant_type: "authorization_code", code, redirect_uri: callbackUrl(provider) });
  const prev = secretOf(r);
  saveRow(r.user_id, { provider, status: "pending", secret: { ...prev, ...tok, refresh_token: tok.refresh_token ?? prev.refresh_token }, oauth_state: null, redirect_url: r.redirect_url });
  return r.redirect_url || `${appUrl()}/dashboard/jobs?tab=auto-apply&inbox_return=1`;
}
async function accessToken(userId: string, r: any): Promise<string> {
  const s = secretOf(r);
  if (s.access_token && (s.expires_at ?? 0) > Date.now() + 60_000) return s.access_token;
  if (!s.refresh_token) throw new Error("no refresh token");
  const tok = await tokenRequest(r.provider, { grant_type: "refresh_token", refresh_token: s.refresh_token });
  saveRow(userId, { provider: r.provider, status: r.status, secret: { ...s, ...tok, refresh_token: tok.refresh_token ?? s.refresh_token } });
  return tok.access_token;
}
const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
async function gmailRead(token: string, since: Date): Promise<InboxMessage[]> {
  const H = { authorization: `Bearer ${token}` };
  const q = encodeURIComponent(`after:${Math.floor(since.getTime() / 1000) - 60}`);
  const list: any = await (await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=20`, { headers: H })).json();
  const out: InboxMessage[] = [];
  for (const m of list.messages ?? []) {
    const d: any = await (await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`, { headers: H })).json();
    const h = (n: string) => d.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value ?? "";
    const parts: string[] = [];
    const walk = (p: any) => { if (p?.body?.data && /text\/(plain|html)/.test(p.mimeType ?? "")) parts.push(b64(p.body.data)); for (const c of p?.parts ?? []) walk(c); };
    walk(d.payload);
    out.push({ from: h("from"), subject: h("subject"), date: new Date(Number(d.internalDate) || Date.now()), text: parts.join("\n").replace(/<[^>]+>/g, " ") });
  }
  return out;
}
async function outlookRead(token: string, since: Date): Promise<InboxMessage[]> {
  const f = encodeURIComponent(`receivedDateTime ge ${new Date(since.getTime() - 60_000).toISOString()}`);
  const d: any = await (await fetch(`https://graph.microsoft.com/v1.0/me/messages?$filter=${f}&$top=20&$select=from,subject,receivedDateTime,body`, { headers: { authorization: `Bearer ${token}` } })).json();
  return (d.value ?? []).map((m: any) => ({ from: m.from?.emailAddress?.address ?? "", subject: m.subject ?? "", date: new Date(m.receivedDateTime), text: String(m.body?.content ?? "").replace(/<[^>]+>/g, " ") }));
}

/** Messages received since `since`. Throws when the mailbox can't be read. */
export async function readInbox(userId: string, since: Date): Promise<InboxMessage[]> {
  if (readerOverride) return readerOverride(userId, since);
  const r = row(userId); if (!r || r.status === "pending") throw new Error("No inbox connected");
  try {
    const msgs = r.provider === "imap" ? await imapRead(secretOf(r), since) : r.provider === "gmail" ? await gmailRead(await accessToken(userId, r), since) : await outlookRead(await accessToken(userId, r), since);
    run("UPDATE apply_inbox SET last_checked_at=?, last_error=NULL, status='active' WHERE user_id=?", now(), userId);
    return msgs;
  } catch (e: any) {
    run("UPDATE apply_inbox SET last_checked_at=?, last_error=?, status='unverified' WHERE user_id=?", now(), String(e?.message ?? e).slice(0, 300), userId);
    throw e;
  }
}

/** Pull a verification code (or verification link) out of the messages a board just sent. */
export function extractCode(msgs: InboxMessage[], o: { since: Date; hints: string[] }): { code: string | null; link: string | null; from: string } | null {
  const hints = o.hints.map((h) => h.toLowerCase()).filter((h) => h.length >= 3);
  const sorted = [...msgs].filter((m) => m.date.getTime() >= o.since.getTime() - 60_000).sort((a, b) => b.date.getTime() - a.date.getTime());
  for (const m of sorted) {
    const hay = `${m.from} ${m.subject} ${m.text.slice(0, 4000)}`.toLowerCase();
    const relevant = hints.some((h) => hay.includes(h)) || /greenhouse|lever|ashby|workday|myworkday|smartrecruiters|workable|recruitee|icims|taleo|jobvite|bamboohr/.test(hay);
    if (!relevant || !/code|verif|confirm|one[- ]time|security|passcode/.test(hay)) continue;
    const t = m.text.replace(/\s+/g, " ");
    let cand: string | null = null;
    for (const m of t.matchAll(/code|passcode|\botp\b|\bpin\b/gi)) {
      const win = t.slice(m.index!, m.index! + 160);
      const tok = [...win.matchAll(/\b[A-Z0-9]{4,10}\b/g)].map((x) => x[0]).find((x) => (/\d/.test(x) && !/^(19|20)\d\d$/.test(x)) || (x.length >= 6 && /^[A-Z]+$/.test(x)));
      if (tok) { cand = tok; break; }
    }
    const digits = t.match(/\b(\d{4,8})\b/g)?.find((d) => !/^(19|20)\d\d$/.test(d));
    const link = t.match(/https?:\/\/[^\s"'<>]+(verify|confirm|activate|validation)[^\s"'<>]*/i)?.[0] ?? null;
    const code = cand ?? digits ?? null;
    if (code || link) return { code, link, from: m.from };
  }
  return null;
}
/** Poll the mailbox for the code for up to timeoutMs. Null when not connected or nothing arrived. */
export async function waitForInboxCode(userId: string, o: { since: Date; hints: string[]; timeoutMs: number; signal?: AbortSignal }): Promise<{ code: string | null; link: string | null } | null> {
  if (!readerOverride && !isConnected(userId)) return null;
  const end = Date.now() + o.timeoutMs;
  while (Date.now() < end && !o.signal?.aborted) {
    try { const hit = extractCode(await readInbox(userId, o.since), o); if (hit) return hit; }
    catch { return null; }
    await new Promise((r) => setTimeout(r, Number(process.env.APPLY_INBOX_POLL_MS ?? 5000)));
  }
  return null;
}

export async function connectImap(userId: string, b: { address: string; password: string; host?: string | null; port?: number | null }) {
  const s: Secret = { host: b.host || imapHostFor(b.address), port: b.port || 993, user: b.address, pass: b.password.replace(/\s+/g, "") };
  try { await verifyImap(s); }
  catch (e: any) { throw new ApiError(400, `We couldn't sign in to ${s.host}. Check the address and app password (not your normal password).`, { code: "imap_failed", extra: { detail: String(e?.message ?? e).slice(0, 200) } }); }
  saveRow(userId, { provider: "imap", address: b.address, status: "active", secret: s });
  return inboxState(userId);
}
/** After OAuth: check we can actually read the mailbox. */
export async function settle(userId: string): Promise<{ status: boolean; message?: string }> {
  const r = row(userId); if (!r) return { status: false, message: "We couldn't confirm the connection. Try connecting again." };
  if (r.provider === "imap") return { status: r.status === "active" };
  try {
    const token = await accessToken(userId, r);
    let address: string | null = null;
    if (r.provider === "gmail") { const p: any = await (await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${token}` } })).json(); address = p.emailAddress ?? null; }
    else { const p: any = await (await fetch("https://graph.microsoft.com/v1.0/me", { headers: { authorization: `Bearer ${token}` } })).json(); address = p.mail ?? p.userPrincipalName ?? null; }
    if (!address) throw new Error("no address");
    run("UPDATE apply_inbox SET status='active', address=?, updated_at=? WHERE user_id=?", address, now(), userId);
    return { status: true, message: `${r.provider === "gmail" ? "Gmail" : "Outlook"} connected. We'll read the code for you.` };
  } catch {
    run("UPDATE apply_inbox SET status='unverified', updated_at=? WHERE user_id=?", now(), userId);
    return { status: false, message: "We couldn't confirm the connection. Try connecting again." };
  }
}
export async function disconnect(userId: string) {
  const r = row(userId);
  if (r?.provider === "gmail") { const s = secretOf(r); const t = s.refresh_token ?? s.access_token; if (t) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t)}`, { method: "POST" }).catch(() => {}); }
  run("DELETE FROM apply_inbox WHERE user_id=?", userId);
}
