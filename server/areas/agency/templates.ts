import { all, now, run } from "../../lib/db.ts";
import { appUrl } from "../../lib/util.ts";
import { getBrand } from "./settings.ts";

/** Transactional email templates (spec 06 §5.3). The same codes are used by sign-up, reset and invites. */
export type TemplateCode = "invite_user" | "welcome_email" | "reset_password" | "verify_email";
export const PLACEHOLDERS = [
  { token: "{{OTP}}", description: "One-time verification code" },
  { token: "{{AgencyDomain}}", description: "Your custom domain URL" },
  { token: "{{AgencyName}}", description: "Your agency name" },
  { token: "{{UserName}}", description: "The user's name" },
  { token: "{{Email}}", description: "The user's email address" },
  { token: "{{ConfirmationURL}}", description: "Confirmation link" },
];

const wrap = (inner: string) => `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111">
  <h2 style="margin:0 0 16px">{{AgencyName}}</h2>
  ${inner}
  <p style="margin-top:32px;font-size:12px;color:#6b7280">You received this email from {{AgencyName}} ({{AgencyDomain}}).</p>
</div>`;

export const TEMPLATE_DEFAULTS: Record<TemplateCode, { name: string; slug: string; description: string; subject: string; body: string }> = {
  invite_user: {
    name: "Invite user", slug: "invite-user", description: "Invite users who don't yet have an account to sign up",
    subject: "You are invited to {{AgencyName}}",
    body: wrap(`<p>Hi {{UserName}},</p><p>You have been invited to join {{AgencyName}}. Sign in with <b>{{Email}}</b> to get started.</p><p><a href="{{ConfirmationURL}}" style="display:inline-block;background:#0b4a45;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Accept invitation</a></p>`),
  },
  welcome_email: {
    name: "Welcome email", slug: "welcome-email", description: "Sent when a new user successfully registers on your platform",
    subject: "Welcome to {{AgencyName}}!",
    body: wrap(`<p>Hi {{UserName}},</p><p>Welcome to {{AgencyName}}. Your account <b>{{Email}}</b> is ready.</p><p><a href="{{AgencyDomain}}/dashboard">Open your dashboard</a></p>`),
  },
  reset_password: {
    name: "Reset password", slug: "reset-password", description: "Allow users to reset their password if they forget it",
    subject: "Reset your {{AgencyName}} password",
    body: wrap(`<p>Hi {{UserName}},</p><p>Use this code to reset your password:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">{{OTP}}</p><p>The code is valid for 10 minutes. If you didn't ask to reset your password, you can ignore this email.</p>`),
  },
  verify_email: {
    name: "Verify email", slug: "verify-email", description: "Sent to verify a user's email address",
    subject: "Verify your {{AgencyName}} email",
    body: wrap(`<p>Hi {{UserName}},</p><p>Your verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">{{OTP}}</p><p>The code is valid for 10 minutes.</p>`),
  },
};
export const TEMPLATE_CODES = Object.keys(TEMPLATE_DEFAULTS) as TemplateCode[];

export function listTemplates() {
  const saved = new Map(all<any>("SELECT * FROM agency_email_templates").map((r) => [r.code, r]));
  return TEMPLATE_CODES.map((code) => {
    const d = TEMPLATE_DEFAULTS[code]; const s = saved.get(code);
    return { code, slug: d.slug, name: d.name, description: d.description, subject_line: s?.subject_line ?? d.subject, body_html: s?.body_html ?? d.body, customized: !!s, updated_at: s?.updated_at ?? null };
  });
}
export function getTemplate(code: TemplateCode) { return listTemplates().find((t) => t.code === code)!; }
export function saveTemplate(code: TemplateCode, subject: string, body: string) {
  run("INSERT INTO agency_email_templates (code, subject_line, body_html, updated_at) VALUES (?,?,?,?) ON CONFLICT(code) DO UPDATE SET subject_line=excluded.subject_line, body_html=excluded.body_html, updated_at=excluded.updated_at", code, subject, body, now());
  return getTemplate(code);
}
export function resetTemplate(code: TemplateCode) { run("DELETE FROM agency_email_templates WHERE code=?", code); return getTemplate(code); }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
export type TemplateVars = { OTP?: string; UserName?: string; Email?: string; ConfirmationURL?: string };
/** Fill placeholders. Values are HTML-escaped in the body; the subject stays plain text. */
export function renderTemplate(code: TemplateCode, vars: TemplateVars, override?: { subject_line: string; body_html: string }) {
  const t = override ?? getTemplate(code);
  const b = getBrand();
  const values: Record<string, string> = { AgencyName: b.name || "Headstart", AgencyDomain: appUrl(), UserName: vars.UserName || (vars.Email ? vars.Email.split("@")[0]! : "there"), Email: vars.Email ?? "", OTP: vars.OTP ?? "", ConfirmationURL: vars.ConfirmationURL ?? `${appUrl()}/signin` };
  const fill = (s: string, html: boolean) => s.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in values ? (html ? esc(values[k]!) : values[k]!) : m));
  const html = fill(t.body_html, true);
  const text = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|h\d|div|li)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n").trim();
  return { subject: fill(t.subject_line, false), html, text };
}
export const templateExists = (code: string): code is TemplateCode => (TEMPLATE_CODES as string[]).includes(code);
