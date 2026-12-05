/** Sends through Resend when configured; otherwise logs so local flows (reset links, invites) stay usable. */
export const emailConfigured = () => !!process.env.RESEND_API_KEY;
export async function sendEmail(m: { to: string; subject: string; text: string; html?: string }): Promise<{ sent: boolean }> {
  if (!emailConfigured()) { if (process.env.NODE_ENV !== "test") console.log(`[email not configured] to=${m.to} subject=${m.subject}\n${m.text}`); return { sent: false }; }
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: process.env.EMAIL_FROM ?? "Headstart <onboarding@resend.dev>", to: m.to, subject: m.subject, text: m.text, html: m.html }) });
  if (!r.ok) {
    const body = await r.text();
    // Resend's sandbox sender only delivers to the account owner's own address until a domain is verified.
    const hint = r.status === 403 && /resend\.dev|verify a domain|not verified/i.test(body) ? " Verify your domain at resend.com/domains and set EMAIL_FROM to an address on it." : r.status === 401 ? " Check RESEND_API_KEY." : r.status === 429 ? " Resend rate or quota limit reached." : "";
    throw new Error(`Email failed: ${r.status} ${body.slice(0, 300)}${hint}`);
  }
  return { sent: true };
}
