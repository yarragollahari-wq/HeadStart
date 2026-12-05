/** Shared fixtures for the documents tests (pure; no server imports). */
import { emptyResumeData, normalizeResumeData } from "../server/areas/documents/shared/sections.ts";

/** Sample resume used across tests (the spec's thumbnail fixture, trimmed). */
export function sample() {
  const d = emptyResumeData();
  Object.assign(d.resume, {
    "personal-information-first-name_0": "Jessica", "personal-information-last-name_0": "Pearson", "personal-information-headline_0": "Senior Software Engineer",
    "personal-information-email_0": "jessica@example.com", "personal-information-phone-number_0": "+1 617 555 0100", "personal-information-city_0": "Boston", "personal-information-country_0": "USA",
    "personal-information-linkedin-url_0": "https://linkedin.com/in/jessicapearson",
    "summary-profile_0": "<p>Software engineer with 8 years of experience building web platforms in TypeScript and React for e-commerce companies.</p>",
    "work-experience-job-title_0": "Senior Software Engineer", "work-experience-company-name_0": "Tech Solutions Corp.", "work-experience-city_0": "Boston",
    "work-experience-from-date_0": "2019-03-15", "work-experience-to-date_0": "present",
    "work-experience-description_0": "<ul><li>Led a team of 6 engineers to rebuild the checkout, raising conversion by 12%.</li><li>Built a React design system used by 4 product teams.</li><li>Cut page load time by 40% through code splitting.</li></ul>",
    "work-experience-job-title_1": "Software Engineer", "work-experience-company-name_1": "Webly", "work-experience-from-date_1": "2015-06-15", "work-experience-to-date_1": "2019-02-15",
    "work-experience-description_1": "<ul><li>Responsible for maintaining the billing service.</li><li>I was involved in migrating services to AWS.</li><li>Developed REST APIs in Node.js.</li></ul>",
    "education-institution-name_0": "MIT", "education-degree_0": "BS", "education-field-of-study_0": "Computer Science", "education-from-date_0": "2011-09-15", "education-to-date_0": "2015-06-15",
    "skill-category_0": "Programming Languages", "skill-values_0": ["TypeScript", "JavaScript", "Python"], "skill-category_1": "Frameworks", "skill-values_1": ["React", "Node.js"],
  });
  return normalizeResumeData(d);
}
export async function sseEvents(res: Response) {
  const t = await res.text();
  return t.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
}
export async function upload(app: { request: (p: string, i?: RequestInit) => Response | Promise<Response> }, cookie: string, path: string, file: File, extra: Record<string, string> = {}) {
  const fd = new FormData(); fd.append("file", file); for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  const res = await app.request(path, { method: "POST", body: fd, headers: cookie ? { cookie } : {} });
  return { status: res.status, data: await res.json() as any };
}
export const RESUME_TEXT = `Jessica Pearson
Senior Software Engineer
jessica@example.com | +1 617 555 0100 | Boston, MA | linkedin.com/in/jessicapearson

SUMMARY
Software engineer with 8 years of experience building web platforms.

EXPERIENCE
Senior Software Engineer, Tech Solutions Corp. Mar 2019 - Present
• Led a team of 6 engineers to rebuild the checkout, raising conversion by 12%.
• Built a React design system used by 4 product teams.

EDUCATION
MIT, BS Computer Science 2011 - 2015

SKILLS
TypeScript, React, Node.js, AWS`;

