import { all, get, insert, now, run, update } from "../../lib/db.ts";
import { sendEmail } from "../../lib/email.ts";
import { newId } from "../../lib/util.ts";
import { firstNameOf, publicOrigin, type TwinRow } from "./core.ts";

/**
 * Visitor questions Twinny couldn't answer (spec 05 §2.7.3, §6.1): deduped by normalised text with
 * asked_count++, an in-app notification for each new question, and at most one email a day
 * ("New questions for you", Twinny emails setting).
 */
export const normQuestion = (q: string) => q.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 300);
const DAY = 24 * 3600_000;

export function logVisitorQuestion(t: TwinRow, question: string): { id: string; isNew: boolean } {
  const q = question.trim().slice(0, 1000);
  const norm = normQuestion(q);
  const ex = get<any>("SELECT * FROM twin_visitor_questions WHERE twin_id=? AND norm=?", t.id, norm);
  if (ex) {
    // A dismissed or answered question that is asked again re-opens only when it was dismissed.
    update("twin_visitor_questions", { id: ex.id }, { asked_count: ex.asked_count + 1, last_asked_at: now(), status: ex.status === "dismissed" ? "open" : ex.status });
    return { id: ex.id, isNew: false };
  }
  const id = newId("tvq");
  insert("twin_visitor_questions", { id, twin_id: t.id, question: q, norm, asked_count: 1, status: "open", first_asked_at: now(), last_asked_at: now() });
  insert("notifications", { id: newId("ntf"), user_id: t.user_id, kind: "twin_question", title: "Twinny got a question it couldn't answer", body: q.slice(0, 300), link: "/dashboard/twinny?tab=knowledge", created_at: now() });
  void maybeEmail(t.user_id).catch((e) => console.error("[twin email]", e?.message ?? e));
  return { id, isNew: true };
}

/** Send the "new questions" email when the owner allows it and none went out in the last 24 h. */
export async function maybeEmail(userId: string): Promise<boolean> {
  const t = get<TwinRow>("SELECT * FROM twins WHERE user_id=?", userId);
  if (!t || !t.notify_inbox) return false;
  if (t.last_inbox_email_at && Date.now() - Date.parse(t.last_inbox_email_at) < DAY) return false;
  const pending = all<any>("SELECT * FROM twin_visitor_questions WHERE twin_id=? AND status='open' AND notified_at IS NULL ORDER BY last_asked_at DESC LIMIT 20", t.id);
  if (!pending.length) return false;
  const u = get<any>("SELECT email FROM users WHERE id=? AND disabled_at IS NULL", userId);
  if (!u?.email) return false;
  const stamp = now();
  update("twins", { id: t.id }, { last_inbox_email_at: stamp });
  run(`UPDATE twin_visitor_questions SET notified_at=? WHERE id IN (${pending.map(() => "?").join(",")})`, stamp, ...pending.map((p) => p.id));
  const link = `${publicOrigin()}/dashboard/twinny?tab=knowledge`;
  const first = firstNameOf(t.display_name);
  const n = pending.length;
  await sendEmail({
    to: u.email,
    subject: n === 1 ? "Someone asked your Twinny something it couldn't answer" : `${n} new questions for your Twinny`,
    text: `Hi${first ? ` ${first}` : ""},\n\n${n === 1 ? "Someone asked your Twinny a question it wasn't told the answer to:" : "People asked your Twinny questions it wasn't told the answer to:"}\n\n${pending.map((p) => `• ${p.question}${p.asked_count > 1 ? ` (asked ${p.asked_count} times)` : ""}`).join("\n")}\n\nAnswer once and Twinny uses it from now on:\n${link}\n\nYou get at most one of these emails a day. Turn them off under Account Settings → Twinny emails.`,
    html: `<p>Hi${first ? ` ${escapeHtml(first)}` : ""},</p><p>${n === 1 ? "Someone asked your Twinny a question it wasn't told the answer to:" : "People asked your Twinny questions it wasn't told the answer to:"}</p><ul>${pending.map((p) => `<li>${escapeHtml(p.question)}${p.asked_count > 1 ? ` <span style="color:#6b6680">(asked ${p.asked_count} times)</span>` : ""}</li>`).join("")}</ul><p><a href="${link}">Answer them</a>. Twinny uses your answer from now on.</p><p style="color:#6b6680;font-size:12px">At most one email a day. Turn these off under Account Settings → Twinny emails.</p>`,
  });
  return true;
}
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Hourly: questions that arrived inside the 24 h window go out once it has passed. */
export async function flushInboxEmails(): Promise<void> {
  const owners = all<any>("SELECT DISTINCT t.user_id FROM twins t JOIN twin_visitor_questions q ON q.twin_id=t.id WHERE t.notify_inbox=1 AND q.status='open' AND q.notified_at IS NULL");
  for (const o of owners) await maybeEmail(o.user_id).catch(() => false);
}
