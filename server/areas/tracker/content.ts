/**
 * Server-defined tracker content: default statuses, per-status checklists and the email template library.
 * The original serves checklist and email content from its backend (spec 04 §2.6, open question 4); this is new copy.
 */
export type Column = { name: string; value: string; color: string; visible: boolean };

export const DEFAULT_STATUSES: Column[] = [
  { name: "Saved", value: "saved", color: "#4A00FF", visible: true },
  { name: "Applied", value: "applied", color: "#FF4500", visible: true },
  { name: "Interviewing", value: "interviewing", color: "#006BD7", visible: true },
  { name: "Negotiating", value: "negotiating", color: "#20B2AA", visible: true },
  { name: "Offer Accepted", value: "offer-accepted", color: "#007B47", visible: true },
  { name: "Offer Declined", value: "offer-declined", color: "#A45C03", visible: true },
  { name: "Rejected", value: "rejected", color: "#e6151f", visible: true },
  { name: "Archived", value: "archived", color: "#808080", visible: true },
];
export const STATUS_PALETTE = ["#DC2626", "#F97316", "#92400E", "#166534", "#3B82F6", "#2563EB", "#7C3AED", "#A855F7", "#EC4899", "#6B7280"];
export const statusValue = (name: string) => name.toLowerCase().replace(/\s+/g, "-");

type Point = { type: "text"; content: { description: string } } | { type: "hyper_link"; content: { description: string; link: string; link_text: string } };
export type ChecklistItem = { id: string; title: string; checklist_points: Point[] };
const t = (description: string): Point => ({ type: "text", content: { description } });
const a = (description: string, link_text: string, link: string): Point => ({ type: "hyper_link", content: { description, link, link_text } });

export const CHECKLISTS: Record<string, ChecklistItem[]> = {
  saved: [
    { id: "saved-read-jd", title: "Read the job description closely", checklist_points: [t("Highlight the must-have skills and the nice-to-haves."), t("Note the words the posting repeats: they are the keywords an ATS looks for."), t("Write down any question you would want answered before applying.")] },
    { id: "saved-research", title: "Research the company", checklist_points: [t("Read the company's about page, recent news and product pages."), t("Check how the team describes its culture and values."), a("Look up current and former employees on LinkedIn to understand the team.", "LinkedIn", "https://www.linkedin.com/")] },
    { id: "saved-tailor", title: "Tailor your resume to this role", checklist_points: [t("Open the job and use Build Resume to tailor a resume to the description."), t("Lead your bullets with results that match the role's priorities."), t("Link the tailored resume to this job so you know what you sent.")] },
    { id: "saved-cover", title: "Write a cover letter", checklist_points: [t("Use Build Cover Letter to draft one from this job's description."), t("Name one specific reason you want this company, not just this role.")] },
    { id: "saved-referral", title: "Look for a referral", checklist_points: [t("Search your network for anyone at the company."), t("Send a short, specific referral request (see Email Templates)."), t("Add the person under Contacts so you can follow up.")] },
  ],
  applied: [
    { id: "applied-confirm", title: "Confirm your application went through", checklist_points: [t("Look for the confirmation email and save it."), t("Note the date you applied and the resume version you sent.")] },
    { id: "applied-followup", title: "Plan a follow-up", checklist_points: [t("If you hear nothing in 7 to 10 days, send a polite follow-up."), t("Applied jobs with no movement in 14 days show under Gone quiet in the list view.")] },
    { id: "applied-contact", title: "Find the hiring manager or recruiter", checklist_points: [a("Search the company and role title on LinkedIn to find who is hiring.", "LinkedIn", "https://www.linkedin.com/"), t("Add them as a contact on this job.")] },
    { id: "applied-prep", title: "Start preparing early", checklist_points: [t("Draft your answers to tell me about yourself and why this company."), t("Run a mock interview for this role from Mock Interviews.")] },
  ],
  interviewing: [
    { id: "int-logistics", title: "Confirm the interview details", checklist_points: [t("Confirm the date, time zone, format and who you will meet."), t("Add the interview and its interviewers under Interviews.")] },
    { id: "int-research", title: "Research your interviewers", checklist_points: [t("Read each interviewer's profile and recent work."), t("Prepare one thoughtful question for each of them.")] },
    { id: "int-stories", title: "Prepare your stories", checklist_points: [t("Pick 4 to 6 work stories that show the skills this role needs."), t("Shape each one as situation, task, action and result, with numbers where you have them.")] },
    { id: "int-practice", title: "Practise out loud", checklist_points: [t("Run a mock interview with this job description and review the feedback."), t("Time your answers: aim for 1 to 2 minutes each.")] },
    { id: "int-thanks", title: "Send a thank-you note", checklist_points: [t("Send it within 24 hours of each round (see Email Templates)."), t("Mention one specific thing you discussed.")] },
  ],
  negotiating: [
    { id: "neg-market", title: "Know your market value", checklist_points: [t("Collect salary data for the role, level and location from several sources."), t("Decide your target number and your walk-away number before you talk.")] },
    { id: "neg-package", title: "Review the whole package", checklist_points: [t("Base, bonus, equity, benefits, leave, flexibility, start date and title all count."), t("Ask for the offer in writing.")] },
    { id: "neg-counter", title: "Make a clear counter-offer", checklist_points: [t("Thank them, restate your excitement, then give one specific number with your reasons."), t("Use the negotiation templates under Email Templates as a starting point.")] },
  ],
  "offer-accepted": [
    { id: "acc-confirm", title: "Confirm the offer in writing", checklist_points: [t("Sign the offer letter and keep a copy."), t("Confirm your start date and first-day details.")] },
    { id: "acc-others", title: "Close out other applications", checklist_points: [t("Withdraw politely from other processes you are in."), t("Thank the people who helped you along the way.")] },
    { id: "acc-notice", title: "Resign from your current role", checklist_points: [t("Give notice in person first, then in writing."), t("Draft a resignation letter from My Documents.")] },
  ],
  "offer-declined": [
    { id: "dec-reply", title: "Decline graciously", checklist_points: [t("Thank them for the offer and their time, and keep the door open."), t("Use the decline template under Email Templates.")] },
    { id: "dec-reflect", title: "Note what made you decline", checklist_points: [t("Write down the reasons so your next search targets the right roles.")] },
  ],
  rejected: [
    { id: "rej-feedback", title: "Ask for feedback", checklist_points: [t("Send a short note thanking them and asking what you could improve.")] },
    { id: "rej-network", title: "Stay in touch", checklist_points: [t("Connect with the recruiter and interviewers on LinkedIn."), t("Ask to be considered for future roles.")] },
    { id: "rej-review", title: "Review and move on", checklist_points: [t("Note which stage you reached and what you would do differently."), t("Archive the job when you are done.")] },
  ],
  archived: [
    { id: "arc-notes", title: "Leave yourself a note", checklist_points: [t("Write down why this job was archived so you remember if it comes back.")] },
  ],
};

export type EmailContext = { id: string; code: string; name: string };
export type EmailTemplate = { id: string; context: string; state: string; action: string; template_subject: string; template_content: string };

/** Placeholders: {{your_name}} {{company}} {{job_title}} {{contact_name}} {{interview_date}}. Filled from the job when known. */
const LIB: { state: string; context: EmailContext; templates: { action: string; subject: string; body: string }[] }[] = [
  { state: "saved", context: { id: "ctx-saved-referral", code: "referral", name: "Referral Request" }, templates: [
    { action: "Ask a connection for a referral", subject: "Quick question about the {{job_title}} role at {{company}}", body: "Hi {{contact_name}},\n\nI hope you're doing well. I noticed {{company}} is hiring a {{job_title}}, and it looks like a strong fit for my background.\n\nWould you be open to referring me, or sharing a few minutes on what the team is like? I've attached my resume so you can see whether it makes sense. No pressure at all if it isn't a good time.\n\nThank you,\n{{your_name}}" },
    { action: "Reach out to a stranger at the company", subject: "Curious about {{job_title}} work at {{company}}", body: "Hi {{contact_name}},\n\nI came across your profile while reading about {{company}}. I'm applying for the {{job_title}} role and would love to hear how you find working on the team.\n\nWould you have 15 minutes for a quick call this week or next? I'm happy to work around your schedule.\n\nBest regards,\n{{your_name}}" },
  ] },
  { state: "saved", context: { id: "ctx-saved-info", code: "information", name: "Informational Interview" }, templates: [
    { action: "Request an informational interview", subject: "Learning more about {{company}}", body: "Hi {{contact_name}},\n\nI'm exploring {{job_title}} roles and {{company}} stands out to me. I'd really value hearing about your experience there and what makes someone successful on your team.\n\nWould a 20-minute call sometime in the next two weeks work for you?\n\nThanks so much,\n{{your_name}}" },
  ] },
  { state: "applied", context: { id: "ctx-applied-followup", code: "follow_up", name: "Application Follow-up" }, templates: [
    { action: "Follow up after applying", subject: "Following up on my {{job_title}} application", body: "Hi {{contact_name}},\n\nI applied for the {{job_title}} position at {{company}} recently and wanted to follow up. I'm very interested in the role and confident my experience would let me contribute quickly.\n\nIs there any additional information I can share to help with your review?\n\nThank you for your time,\n{{your_name}}" },
    { action: "Nudge after two weeks of silence", subject: "Checking in: {{job_title}} at {{company}}", body: "Hi {{contact_name}},\n\nI wanted to check in on my application for the {{job_title}} role. I'm still very excited about the opportunity at {{company}}.\n\nIf the role has been filled or the timeline has changed, I'd appreciate knowing. Either way, thank you for considering me.\n\nBest,\n{{your_name}}" },
  ] },
  { state: "applied", context: { id: "ctx-applied-recruiter", code: "recruiter", name: "Message to Recruiter" }, templates: [
    { action: "Introduce yourself to the recruiter", subject: "{{job_title}} application: {{your_name}}", body: "Hi {{contact_name}},\n\nI just applied for the {{job_title}} role at {{company}}. I wanted to introduce myself directly and say how much the role appeals to me.\n\nIn short: I bring the experience the posting asks for and a track record of measurable results. I'd love to talk about how I can help the team.\n\nThank you,\n{{your_name}}" },
  ] },
  { state: "interviewing", context: { id: "ctx-int-thanks", code: "thank_you", name: "Thank You Note" }, templates: [
    { action: "Thank you after an interview", subject: "Thank you for your time today", body: "Hi {{contact_name}},\n\nThank you for taking the time to speak with me about the {{job_title}} role. I enjoyed learning more about the team and the work ahead at {{company}}.\n\nOur conversation made me even more excited about the opportunity. Please let me know if there's anything else I can provide.\n\nBest regards,\n{{your_name}}" },
    { action: "Thank you after a final round", subject: "Thank you, and a final note on the {{job_title}} role", body: "Hi {{contact_name}},\n\nThank you for the final conversation today. Meeting the wider team confirmed that {{company}} is where I want to do my best work.\n\nI'm confident I can make a strong contribution in the {{job_title}} role and look forward to hearing about next steps.\n\nWarm regards,\n{{your_name}}" },
  ] },
  { state: "interviewing", context: { id: "ctx-int-schedule", code: "scheduling", name: "Scheduling" }, templates: [
    { action: "Confirm an interview", subject: "Confirming our interview on {{interview_date}}", body: "Hi {{contact_name}},\n\nThank you for the invitation. I'm confirming my interview for the {{job_title}} role on {{interview_date}}.\n\nPlease let me know if there's anything I should prepare in advance.\n\nLooking forward to it,\n{{your_name}}" },
    { action: "Ask to reschedule", subject: "Request to reschedule our interview", body: "Hi {{contact_name}},\n\nI'm very much looking forward to interviewing for the {{job_title}} role. Unfortunately, something unavoidable has come up at our scheduled time.\n\nWould it be possible to move our conversation? I'm available at most times over the next few days and will gladly fit your schedule.\n\nApologies for the inconvenience, and thank you for understanding.\n\n{{your_name}}" },
    { action: "Follow up after the interview", subject: "Following up on my {{job_title}} interview", body: "Hi {{contact_name}},\n\nI wanted to follow up on my interview for the {{job_title}} position. I remain very interested in joining {{company}} and would be glad to share anything else that would help your decision.\n\nThank you again,\n{{your_name}}" },
  ] },
  { state: "negotiating", context: { id: "ctx-neg-counter", code: "negotiation", name: "Salary Negotiation" }, templates: [
    { action: "Make a counter-offer", subject: "{{job_title}} offer", body: "Hi {{contact_name}},\n\nThank you for the offer for the {{job_title}} role. I'm excited about joining {{company}} and the work we discussed.\n\nBased on the scope of the role and market data for similar positions, I'd like to ask whether there is flexibility to bring the base salary to [your number]. I believe that reflects the impact I'll bring from day one.\n\nI'm keen to make this work and happy to talk it through.\n\nBest regards,\n{{your_name}}" },
    { action: "Ask for time to decide", subject: "Thank you for the offer", body: "Hi {{contact_name}},\n\nThank you so much for the offer for the {{job_title}} position. I'm grateful and genuinely excited.\n\nCould I have until [date] to review the details and give you a considered answer?\n\nThank you for understanding,\n{{your_name}}" },
  ] },
  { state: "negotiating", context: { id: "ctx-neg-benefits", code: "benefits", name: "Benefits and Terms" }, templates: [
    { action: "Negotiate beyond salary", subject: "A few questions about the offer", body: "Hi {{contact_name}},\n\nThank you again for the offer. Before I confirm, I'd love to discuss a couple of points: [start date / remote days / equity / signing bonus / learning budget].\n\nThese would make a real difference to me, and I'm confident we can find an arrangement that works for both of us.\n\nBest,\n{{your_name}}" },
  ] },
  { state: "offer-accepted", context: { id: "ctx-acc-accept", code: "acceptance", name: "Accepting the Offer" }, templates: [
    { action: "Accept the offer", subject: "Accepting the {{job_title}} offer", body: "Hi {{contact_name}},\n\nI'm delighted to formally accept the offer for the {{job_title}} role at {{company}}. Thank you for your support throughout the process.\n\nI look forward to starting on [start date]. Please let me know what you need from me before then.\n\nWith thanks,\n{{your_name}}" },
  ] },
  { state: "offer-accepted", context: { id: "ctx-acc-withdraw", code: "withdraw", name: "Withdraw Other Applications" }, templates: [
    { action: "Withdraw from another process", subject: "Withdrawing my application", body: "Hi {{contact_name}},\n\nThank you for considering me and for the time your team has invested. I've accepted another offer and would like to withdraw my application.\n\nI enjoyed learning about your team and hope our paths cross again.\n\nBest wishes,\n{{your_name}}" },
  ] },
  { state: "offer-declined", context: { id: "ctx-dec-decline", code: "decline", name: "Declining the Offer" }, templates: [
    { action: "Decline an offer", subject: "{{job_title}} offer", body: "Hi {{contact_name}},\n\nThank you very much for offering me the {{job_title}} role at {{company}}. After careful thought, I've decided to decline.\n\nThis wasn't an easy decision. I have great respect for the team and would be glad to stay in touch.\n\nWith appreciation,\n{{your_name}}" },
  ] },
  { state: "rejected", context: { id: "ctx-rej-feedback", code: "feedback", name: "Feedback Request" }, templates: [
    { action: "Ask for feedback", subject: "Thank you, and a quick request", body: "Hi {{contact_name}},\n\nThank you for letting me know about your decision on the {{job_title}} role. While I'm disappointed, I appreciated the chance to meet the team.\n\nIf you have a moment, I'd be grateful for any feedback on how I could strengthen my candidacy in the future.\n\nThank you again,\n{{your_name}}" },
    { action: "Stay in touch for future roles", subject: "Staying in touch", body: "Hi {{contact_name}},\n\nThank you again for considering me for the {{job_title}} position. I remain very interested in {{company}} and would love to be considered for future openings that fit my background.\n\nWishing you and the team the best,\n{{your_name}}" },
  ] },
  { state: "archived", context: { id: "ctx-arc-withdraw", code: "withdraw", name: "Withdraw Application" }, templates: [
    { action: "Withdraw your application", subject: "Withdrawing my {{job_title}} application", body: "Hi {{contact_name}},\n\nThank you for your time and consideration. I've decided to withdraw my application for the {{job_title}} role at {{company}}.\n\nI have a lot of respect for the team and hope we can stay in touch.\n\nBest regards,\n{{your_name}}" },
  ] },
];

export function emailContexts(state: string): EmailContext[] {
  const own = LIB.filter((l) => l.state === state).map((l) => l.context);
  // Custom statuses fall back to the follow-up library.
  return own.length ? own : LIB.filter((l) => l.state === "applied").map((l) => l.context);
}
export function emailTemplates(state: string, context: string): EmailTemplate[] {
  const pool = LIB.filter((l) => l.state === state).length ? LIB.filter((l) => l.state === state) : LIB.filter((l) => l.state === "applied");
  const lib = pool.find((l) => l.context.code === context) ?? pool[0];
  if (!lib) return [];
  return lib.templates.map((tp, i) => ({ id: `${lib.context.id}-${i + 1}`, context: lib.context.code, state, action: tp.action, template_subject: tp.subject, template_content: tp.body }));
}
export function fillTemplate(s: string, v: Record<string, string | null | undefined>): string {
  return s.replace(/\{\{(\w+)\}\}/g, (m, k) => (v[k] ? String(v[k]) : m));
}

export const INTERVIEW_TYPES = [
  { value: "initial-screening", name: "Initial Screening" }, { value: "technical", name: "Technical" }, { value: "behavioral", name: "Behavioral" },
  { value: "cultural-fit", name: "Cultural Fit" }, { value: "case-study", name: "Case Study" }, { value: "coding-or-problem-solving", name: "Coding or Problem-solving" },
  { value: "hr-interview", name: "HR Interview" }, { value: "final-interview", name: "Final Interview" }, { value: "executive-interview", name: "Executive Interview" },
];
export const INTERVIEW_FORMATS = [
  { value: "in-person", name: "In Person" }, { value: "video", name: "Video" }, { value: "phone", name: "Phone" }, { value: "online-assessment", name: "Online Assessment" },
  { value: "panel", name: "Panel" }, { value: "group", name: "Group" }, { value: "written", name: "Written" }, { value: "virtual-reality", name: "Virtual Reality" },
  { value: "asynchronous-video", name: "Asynchronous Video" }, { value: "chat-based", name: "Chat Based" },
];
