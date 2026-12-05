/** Sample resume and letters used for template thumbnails (spec 03 §2.2 fixture: "Jessica Pearson"). */
import { emptyResumeData, normalizeResumeData, type ResumeData } from "./sections.ts";

export function sampleResume(): ResumeData {
  const d = emptyResumeData();
  Object.assign(d.resume, {
    "personal-information-first-name_0": "Jessica", "personal-information-last-name_0": "Pearson", "personal-information-headline_0": "Senior Software Engineer",
    "personal-information-email_0": "jessica.pearson@email.com", "personal-information-phone-number_0": "+1 (617) 555-0142", "personal-information-city_0": "Boston", "personal-information-country_0": "USA",
    "personal-information-linkedin-url_0": "https://linkedin.com/in/jessicapearson",
    "summary-profile_0": "<p>Senior software engineer with 8+ years of experience designing scalable web platforms and leading cross-functional teams. Known for shipping customer-facing products that improve performance, reliability and conversion.</p>",
    "work-experience-job-title_0": "Senior Software Engineer", "work-experience-company-name_0": "Tech Solutions Corp.", "work-experience-city_0": "Boston", "work-experience-country_0": "USA",
    "work-experience-from-date_0": "2019-03-15", "work-experience-to-date_0": "present",
    "work-experience-description_0": "<ul><li>Led a team of 6 engineers to rebuild the checkout flow, increasing conversion by 12%.</li><li>Designed a component library adopted by 4 product teams, cutting UI delivery time by 30%.</li><li>Reduced page load time by 40% through code splitting and caching.</li></ul>",
    "work-experience-job-title_1": "Software Engineer", "work-experience-company-name_1": "Bright Apps Inc.", "work-experience-city_1": "Cambridge", "work-experience-country_1": "USA",
    "work-experience-from-date_1": "2015-07-15", "work-experience-to-date_1": "2019-02-15",
    "work-experience-description_1": "<ul><li>Built REST APIs in Node.js serving 2M requests per day.</li><li>Migrated legacy services to AWS, saving $120K per year.</li></ul>",
    "education-institution-name_0": "Massachusetts Institute of Technology", "education-degree_0": "BS", "education-field-of-study_0": "Computer Science", "education-city_0": "Cambridge",
    "education-from-date_0": "2011-09-15", "education-to-date_0": "2015-06-15",
    "skill-category_0": "Programming Languages", "skill-values_0": ["JavaScript", "TypeScript", "Python", "Java"],
    "skill-category_1": "Frameworks and Libraries", "skill-values_1": ["React", "Node.js", "Express", "Next.js"],
    "skill-category_2": "Development Tools", "skill-values_2": ["Git", "Docker", "Jest"],
    "skill-category_3": "Cloud & DevOps", "skill-values_3": ["AWS", "Kubernetes", "CI/CD"],
    "award-title_0": "Best Innovator", "award-issuer_0": "Tech Solutions Corp.", "award-date_0": "2022-12-15",
    "project-title_0": "E-commerce Platform Redesign", "project-role_0": "Tech Lead", "project-from-date_0": "2021-01-15", "project-to-date_0": "2021-09-15",
    "project-description_0": "<ul><li>Re-architected the storefront with Next.js and a headless CMS.</li></ul>",
    "certification-title_0": "AWS Certified Solutions Architect", "certification-issuer_0": "Amazon Web Services", "certification-date_0": "2020-05-15",
    "volunteering-role_0": "Community Tech Mentor", "volunteering-institution-name_0": "Code for Good", "volunteering-from-date_0": "2018-01-15", "volunteering-to-date_0": "present",
    "reference-person-name_0": "Samuel Johnson", "reference-role_0": "Engineering Manager", "reference-company_0": "Tech Solutions Corp.",
  });
  d.hiddenSections = d.hiddenSections.filter((s) => !["award", "certification"].includes(s.code));
  d.sectionsOrder.push({ code: "certification", name: "Certifications", position: "left" }, { code: "award", name: "Awards", position: "left" });
  return normalizeResumeData(d);
}
export const SAMPLE_COVER: Record<string, string> = {
  "user-information-name_0": "Jessica Pearson", "user-information-job-title_0": "Senior Software Engineer", "user-information-email_0": "jessica.pearson@email.com",
  "user-information-phone-number_0": "+1 (617) 555-0142", "user-information-address_0": "Boston, MA", date_0: "July 26, 2024",
  "hiring-manager-details-name_0": "Jane Smith", "hiring-manager-details-company_0": "Acme Inc.", subject_0: "Application for Senior Frontend Engineer",
  greeting_0: "Dear Ms. Smith,", "opening-text_0": "<p>I am excited to apply for the Senior Frontend Engineer role at Acme. With eight years of experience building fast, reliable web products, I would love to help your team ship its next platform.</p>",
  "letter-main-content_0": "<p>At Tech Solutions Corp., I led a team of six engineers to rebuild our checkout, increasing conversion by 12%. I also designed a component library now used by four product teams.</p><p>I care about performance and accessibility, and I enjoy mentoring engineers.</p>",
  "closing-content_0": "<p>Thank you for your time and consideration. I look forward to discussing how I can contribute to Acme.</p>", "closing-salutation_0": "Sincerely,", signature_0: "Jessica Pearson",
};
export const SAMPLE_RESIGNATION: Record<string, string> = {
  "user-information-resignation-name_0": "Jessica Pearson", "user-information-resignation-job-title_0": "Senior Software Engineer", "user-information-resignation-company_0": "Tech Solutions Corp.",
  "user-information-resignation-email_0": "jessica.pearson@email.com", "resignation-date_0": "July 26, 2024", "hiring-manager-details-resignation-name_0": "Samuel Johnson",
  "hiring-manager-details-resignation-company_0": "Tech Solutions Corp.", "subject-resignation_0": "Resignation – Jessica Pearson", "greeting-resignation_0": "Dear Samuel,",
  "resignation-statement_0": "<p>Please accept this letter as formal notice of my resignation from my position as Senior Software Engineer. My last day will be August 9, 2024.</p>",
  "thanks-for-opportunities_0": "<p>Thank you for the opportunities to grow and lead during my time here.</p>", "help-during-transition_0": "<p>I am happy to help with the transition and hand over my work.</p>",
  "closing-content-resignation_0": "<p>I wish the team continued success.</p>", "closing-salutation-resignation_0": "Sincerely,", "signature-resignation_0": "Jessica Pearson",
};
