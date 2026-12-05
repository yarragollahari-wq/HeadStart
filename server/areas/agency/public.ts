import { sendEmail } from "../../lib/email.ts";
import { ApiError } from "../../lib/http.ts";
import { renderTemplate, type TemplateCode, type TemplateVars } from "./templates.ts";
export { getBrand, themeVars } from "./settings.ts";
export type { TemplateCode } from "./templates.ts";

/**
 * Send one of the agency's transactional emails (verify_email, reset_password, welcome_email, invite_user),
 * rendered from the template the admin saved (or the default). Throws a 502 ApiError when the provider fails.
 */
export async function sendTemplateEmail(code: TemplateCode, to: string, vars: TemplateVars): Promise<{ sent: boolean }> {
  const m = renderTemplate(code, { Email: to, ...vars });
  try { return await sendEmail({ to, subject: m.subject, text: m.text, html: m.html }); }
  catch (e: any) {
    console.error(`[email ${code}]`, e?.message ?? e);
    throw new ApiError(502, "We couldn't send the email. Please try again in a moment.", { code: "email_failed" });
  }
}
