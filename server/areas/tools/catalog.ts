/**
 * Free Tools catalog (spec 04 §3.1 and Appendix A, verbatim), the feature registry used by showFeature and the
 * per-tool next steps. Pure data: the web client imports it through web/src/areas/tools/catalog.ts.
 */
export type FreeTool = { slug: string; name: string; context: string; emoji: string; tagline: string; placeholder: string; cta: string; starterPrompt: string; examples: string[]; buildPrompt: string; defaultPrompt: string; optionsKind: OptionsKind | null; card: "showOptions" | "showKeywordMatch" | "showInterviewPrep" | "text" };
export type OptionsKind = "resume-bullets" | "resume-summary" | "resume-skills" | "resume-objective" | "resume-headline" | "linkedin-headline" | "linkedin-summary" | "bio" | "synonyms" | "action-verbs";
export type Feature = { id: string; name: string; oneLiner: string; benefits: string[]; relevantWhen: string; href: string };
export type NextStep = { featureId: string; title: string; blurb: string; needs?: string; carriesWork?: boolean; ask?: string };

/** Shared suffix inserted where {IB} appears in every buildPrompt. */
export const IB = "Consider every point in the input below — treat each line as a distinct detail and honour it in your output.";

export const FREE_TOOLS: FreeTool[] = [
 {
  "slug": "resume-bullet-point-generator",
  "name": "Bullet Point Generator",
  "context": "resume_bullet_points",
  "emoji": "📝",
  "tagline": "Generate ATS-friendly resume bullet points.",
  "placeholder": "e.g. Software Engineer, entry level, skilled in Python and SQL",
  "cta": "Transform raw experience into ATS-friendly bullet points that actually land interviews",
  "starterPrompt": "Share your job title, experience level, and key skills — and, if you have them, the responsibilities or wins from a specific role. The more specific you are, the tighter the bullets. I'll return action-verb-led, metric-backed, ATS-friendly bullet points you can drop straight into your resume.",
  "examples": [
   "Software Engineer, 3 years, skilled in React, Node.js, AWS",
   "Product Manager at a B2B SaaS company, 5 years experience",
   "Nurse, 2 years, skilled in patient care, EMR systems"
  ],
  "buildPrompt": "Write 4-6 resume bullet points for the person described below. Rules:\n- Start every bullet with a strong past-tense action verb (Led, Built, Shipped, Reduced, Grew, Architected, etc.). Never repeat the same verb.\n- Include a quantifiable result whenever plausible (%, $, time saved, scale, users, latency, revenue). If no metric is given, infer a realistic scope.\n- Keep each bullet to one line ideally, max two. Front-load the impact.\n- Use keywords that survive ATS scans for the stated role; avoid fluff (\"responsible for\", \"helped with\").\n- No preamble, no trailing explanations — only the bullets as a clean markdown list.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write resume bullet points.",
  "optionsKind": "resume-bullets",
  "card": "showOptions"
 },
 {
  "slug": "resume-summary-generator",
  "name": "Summary Generator",
  "context": "resume_summary",
  "emoji": "📄",
  "tagline": "Create a professional resume summary.",
  "placeholder": "e.g. Job Title: Software Engineer, 3 years experience, skilled in React and Node",
  "cta": "Write the resume summary that makes recruiters stop and read",
  "starterPrompt": "Tell me your role, years of experience, strongest skills, and (optionally) the kind of job you're targeting. I'll draft a 3-4 sentence summary that opens your resume with confidence — sharp, ATS-aligned, and recruiter-friendly.",
  "examples": [
   "Senior Data Analyst, 6 years, expert in SQL and Python",
   "Entry-level Marketing Assistant, skilled in Canva and social media",
   "Full-stack developer with 4 years in startups"
  ],
  "buildPrompt": "Write a 3-4 sentence professional resume summary for the candidate below. Requirements:\n- Open with the role + years of experience. Lead with strength.\n- Include 2-3 signature skills or domains relevant to the target role.\n- Mention one concrete impact area (outcomes, scale, recognition) when possible.\n- Close with what they're looking to contribute next.\n- Tone: confident, specific, recruiter-facing. No buzzwords like \"hard-working\", \"team player\". No first person (\"I\"). No preamble.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write my resume summary.",
  "optionsKind": "resume-summary",
  "card": "showOptions"
 },
 {
  "slug": "resume-skills-generator",
  "name": "Skills Generator",
  "context": "resume_skills",
  "emoji": "💡",
  "tagline": "List relevant skills for your role.",
  "placeholder": "e.g. Marketing Manager, mid level, Tech industry. Include soft and hard skills.",
  "cta": "Build a skills section that mirrors the exact role you're chasing",
  "starterPrompt": "Give me your job title, experience level, industry, and any target job description. I'll return a skills section grouped into Hard / Soft / Transferrable skills — tailored to the role and loaded with the exact keywords ATS scanners look for.",
  "examples": [
   "UX Designer, mid level, technology industry",
   "Registered Nurse, 5 years, healthcare",
   "Sales Manager, senior level, SaaS industry"
  ],
  "buildPrompt": "Generate a resume skills section for the role below. Group them under three bold headings in this order: **Hard/Technical Skills**, **Soft Skills**, **Transferrable Skills**. Rules:\n- Under each heading, list 6-10 skills as a comma-separated line OR bullet list.\n- Only list skills that would realistically appear in that role's job description — no generic filler.\n- Match ATS-friendly phrasing (e.g. \"SQL\" not \"SQL Language\", \"Project Management\" not \"managing projects\").\n- Skip a heading only if truly not applicable for the role.\n- No extra commentary before or after.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me pick the right skills for my resume.",
  "optionsKind": "resume-skills",
  "card": "showOptions"
 },
 {
  "slug": "resume-objective-generator",
  "name": "Objective Generator",
  "context": "resume_objective",
  "emoji": "🎯",
  "tagline": "Craft a compelling career objective.",
  "placeholder": "e.g. Software Engineer aiming to build cutting-edge apps",
  "cta": "Open your resume with a one-liner that shows exactly what you bring",
  "starterPrompt": "Share the role you're targeting and your career goal — plus the industry or company type if you know it. I'll write a 1-2 sentence objective that shows you know the role, what you bring, and where you're headed. Best for students, career changers, and junior applicants.",
  "examples": [
   "Software Engineer, aiming to work on cutting-edge AI products",
   "Recent graduate seeking a marketing analyst role",
   "Career changer moving from teaching to UX design"
  ],
  "buildPrompt": "Write a 1-2 sentence resume career objective for the candidate below. Requirements:\n- Sentence 1: name the target role + the value they bring (a signature skill, strength, or perspective).\n- Sentence 2 (optional): the concrete goal at the new role or company.\n- Tailor phrasing to the industry/company type if mentioned.\n- Tone: forward-looking and confident, not desperate. No clichés (\"seeking opportunity to grow\"). No first person. No preamble.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write my resume objective.",
  "optionsKind": "resume-objective",
  "card": "showOptions"
 },
 {
  "slug": "linkedin-headline-generator",
  "name": "LinkedIn Headline",
  "context": "linkedin_headline",
  "emoji": "💼",
  "tagline": "Write a catchy LinkedIn headline.",
  "placeholder": "e.g. Senior content writer helping small businesses grow through content marketing",
  "cta": "Craft the LinkedIn headline that makes hiring managers click, not scroll past",
  "starterPrompt": "Describe who you are, what you do, and who you serve — ideally with a signature strength or outcome. I'll generate 5 LinkedIn headlines: each under 220 chars, keyword-optimized for LinkedIn search, and distinct enough that you can pick the angle that fits you best.",
  "examples": [
   "Digital marketer helping SaaS companies grow through SEO",
   "Software engineer with 5+ years in fintech",
   "Sales manager exceeding targets in B2B tech"
  ],
  "buildPrompt": "Write 5 LinkedIn headlines for the person below. Requirements:\n- Each headline must be under 220 characters (LinkedIn's hard limit).\n- Include at least one role keyword hiring managers search for.\n- Mix angles across the 5 options: e.g. (a) role + value prop, (b) role + specialization + result, (c) \"I help X do Y\" framing, (d) role + tools/tech stack, (e) role + audience served.\n- Use a separator like | or • to break segments where it reads cleanly.\n- Return each headline on its own numbered line. No explanations.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write my LinkedIn headline.",
  "optionsKind": "linkedin-headline",
  "card": "showOptions"
 },
 {
  "slug": "linkedin-summary-generator",
  "name": "LinkedIn Summary",
  "context": "linkedin_summary",
  "emoji": "🔗",
  "tagline": "Generate your LinkedIn About section.",
  "placeholder": "e.g. Tech expert with 10+ years, launched 3 apps, skilled in React. Tone: Formal",
  "cta": "Turn your story into a LinkedIn About section people remember",
  "starterPrompt": "Share a bit about yourself: role, experience, signature achievements, skills, the audience you want to reach, and the tone (formal, friendly, inspirational, etc.). I'll write a 3-5 paragraph LinkedIn About section that tells your story, showcases credibility, and ends with a clear next step for readers.",
  "examples": [
   "Tech lead with 10+ years, launched 3 apps. Tone: Professional",
   "Freelance designer, Adobe Suite expert. Tone: Friendly",
   "Startup founder, raised $2M seed. Tone: Inspirational"
  ],
  "buildPrompt": "Write a LinkedIn \"About\" section for the person below. Structure as 3-5 short paragraphs:\n1. Hook — who they are + the value they deliver (1-2 punchy sentences).\n2. Story / experience — what they've built, scaled, or learned, with specifics.\n3. Expertise — signature skills, tools, or domain areas.\n4. (Optional) Audience — who they help or want to connect with.\n5. Call to action — how to reach out or what to DM about.\n\nTone must match what the user requested (Formal / Friendly / Humorous / Creative / Inspirational). Write in first person. Short sentences over long. No corporate fluff. No emoji unless tone asks for them. No preamble.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write my LinkedIn About section.",
  "optionsKind": "linkedin-summary",
  "card": "showOptions"
 },
 {
  "slug": "job-description-keyword-finder",
  "name": "JD Keyword Finder",
  "context": "job_description_analysis",
  "emoji": "🔍",
  "tagline": "Extract ATS keywords from a job description.",
  "placeholder": "Paste the full job description here...",
  "cta": "Pull every ATS keyword hiding in the job post before you apply",
  "starterPrompt": "Paste a job description and I'll extract the exact keywords ATS scanners are looking for — grouped into Action Verbs, Hard/Tech Skills, and Soft Skills so you know what to mirror in your resume and cover letter.",
  "examples": [
   "Job description: Senior Frontend Engineer — 5+ years with React, TypeScript, Next.js, GraphQL. Team lead experience a plus.",
   "Job description: Marketing Manager — own SEO and paid ads, manage a $500K budget, mentor a team of 3.",
   "Job description: Data Analyst — SQL, Python, Tableau required. Build dashboards and present insights to execs."
  ],
  "buildPrompt": "Extract ATS keywords from the job description below. Output format:\n\n**Action Verbs**\n- bulleted list of action verbs actually used in the JD (lead, build, manage, analyze, …). Keep the JD's form.\n\n**Hard / Tech Skills**\n- bulleted list of named tools, languages, frameworks, certifications, methodologies, domain-specific hard skills.\n\n**Soft Skills**\n- bulleted list of soft skills (communication, leadership, stakeholder management, etc.) — only those clearly implied by the JD.\n\nRules: Do not invent keywords absent from the JD. Keep each bullet 1-3 words where possible. Don't add summaries before or after.\n\n{IB}\n\nInput (job description):\n{INPUT}",
  "defaultPrompt": "Help me find the ATS keywords in a job description.",
  "optionsKind": null,
  "card": "text"
 },
 {
  "slug": "resume-keyword-scanner",
  "name": "Resume Keyword Scanner",
  "context": "resume_job_description_analysis",
  "emoji": "📊",
  "tagline": "Scan your resume against a JD for a match score.",
  "placeholder": "Paste the JD, then your resume text...",
  "cta": "See exactly how well your resume matches the role before a recruiter does",
  "starterPrompt": "Paste the job description AND your resume text. I'll score how well they align, surface the keywords you're missing, confirm the ones you already cover, and flag whether your job title matches what the role wants — so you know exactly what to add before you apply.",
  "examples": [
   "Job description: Senior React engineer, 5+ years, TypeScript, Next.js, AWS. Resume data: Full-stack developer, 6 years with React, Node, Python, built production SaaS apps.",
   "Job description: Marketing Manager — SEO, paid ads, analytics, $500K budget. Resume data: Digital marketer, 3 years running Google Ads, SEO, content strategy.",
   "Job description: Data Scientist — Python, ML, SQL, stats. Resume data: Data analyst, 4 years SQL/Python, early ML model experience."
  ],
  "buildPrompt": "Analyze the resume against the job description below. Output the following sections in this exact order:\n\n**Match Score**\nA single integer 0-100 followed by a one-sentence justification. 80+ = strong match, 60-79 = adequate with gaps, <60 = significant gaps.\n\n**Missing Keywords**\nGroup under Hard/Tech Skills and Soft Skills. List only keywords present in the JD but absent from the resume. Mark \"(important)\" next to any that appear multiple times in the JD or look core to the role.\n\n**Found Keywords**\nSame grouping — keywords that appear in BOTH the JD and the resume.\n\n**Job Title Alignment**\nOne paragraph: does the candidate's title match what the JD asks for? If not, suggest a title rewrite that preserves truth while aligning better.\n\n**Top Fixes**\n3 concrete, prioritized suggestions to improve the score.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me check my resume against a job description.",
  "optionsKind": null,
  "card": "showKeywordMatch"
 },
 {
  "slug": "bio-generator",
  "name": "Bio Generator",
  "context": "generate_bio",
  "emoji": "✨",
  "tagline": "Create a professional or social media bio.",
  "placeholder": "e.g. Tech expert with 10+ years. For social media, professional tone, add emojis.",
  "cta": "Write a bio that nails your tone for any platform in seconds",
  "starterPrompt": "Tell me about yourself (role, wins, what you're about), where the bio will live (LinkedIn, Instagram, Twitter/X, resume, personal site), and the tone you want (professional, casual, creative, etc.). I'll write a bio shaped to the platform's character limits and conventions.",
  "examples": [
   "Tech entrepreneur, social media bio, friendly tone with emojis",
   "Freelance writer, Instagram bio, creative tone",
   "Nonprofit founder, LinkedIn bio, professional tone"
  ],
  "buildPrompt": "Write a bio for the person below. Adapt to:\n- **Platform**: respect the platform's conventions and character limits (Twitter/X bio ≤160 chars; Instagram bio ≤150 chars; LinkedIn About ≈ 1-3 short paragraphs; resume bio 2-3 sentences).\n- **Tone**: match exactly what's requested (professional, casual, creative, confident, etc.).\n- **Formatting**: emojis only if asked for; hashtags only if asked for and relevant to the platform.\n\nContent rules:\n- Lead with who they are + what they do + who they serve.\n- Slip in one credibility cue (scale, years, noteworthy outcome).\n- Close with something personal or a call-to-action depending on platform.\n- No fluff, no preamble.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write a professional bio.",
  "optionsKind": "bio",
  "card": "showOptions"
 },
 {
  "slug": "resume-synonyms",
  "name": "Resume Synonyms",
  "context": "resume_synonyms",
  "emoji": "📖",
  "tagline": "Find better word alternatives for your resume.",
  "placeholder": "e.g. word: Managed, job title: Software Developer",
  "cta": "Swap tired Managed and Helped for words that actually impress",
  "starterPrompt": "Give me a word you're overusing (Managed, Helped, Responsible for, etc.) and your job title. I'll suggest stronger alternatives tuned to your role, each with a short usage example, plus tips and common pitfalls to avoid.",
  "examples": [
   "word: Managed, job title: Software Engineer",
   "word: Helped, job title: Marketing Coordinator",
   "word: Experienced, job title: Project Manager"
  ],
  "buildPrompt": "For the word and job title below, produce:\n\n**Synonyms (6-8)**\nFor each synonym: **Word** — one short sentence showing how it reads in a resume bullet for this role. Choose synonyms that are:\n- stronger / more specific than the original,\n- relevant to the job title (don't give engineering verbs to a marketer),\n- action-oriented past tense when possible.\n\n**Tips**\n3-4 short tips for using action verbs effectively on a resume (variety, specificity, pairing with metrics).\n\n**Mistakes to Avoid**\n3-4 short pitfalls (overusing one verb, vague verbs like \"worked on\", passive voice, inflation).\n\nNo preamble.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me find stronger words for my resume.",
  "optionsKind": "synonyms",
  "card": "showOptions"
 },
 {
  "slug": "resume-headline-generator",
  "name": "Resume Headline",
  "context": "resume_headline",
  "emoji": "🏷️",
  "tagline": "Write an attention-grabbing resume headline.",
  "placeholder": "e.g. Software Engineer, 5+ years, skilled in JavaScript and Python",
  "cta": "Lead your resume with a headline that earns the next read",
  "starterPrompt": "Share your job role, top skills, and a quick note about what makes you strong in that role. I'll write 5 short, punchy resume headlines (think: one-line professional title) you can try at the top of your resume — the one recruiters read before anything else.",
  "examples": [
   "Software Engineer, JavaScript and Python, 5+ years building web apps",
   "Marketing Manager, digital campaigns, ROI-focused",
   "Data Analyst, SQL and Tableau, retail industry"
  ],
  "buildPrompt": "Write 5 resume headlines for the person below. Rules:\n- Each headline is one line, under ~100 characters — short enough to sit in the header of a resume.\n- Formula: [Role] + [1-2 signature skills or domains] + [experience cue OR outcome].\n- Use | or • as a separator if it reads cleanly.\n- Mix 5 distinct angles so the user can pick the best fit.\n- No buzzwords or clichés.\n- Output as a numbered list. No explanations before or after.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me write my resume headline.",
  "optionsKind": "resume-headline",
  "card": "showOptions"
 },
 {
  "slug": "ai-interview-questions-generator",
  "name": "Interview Questions",
  "context": "generate_interview_questions",
  "emoji": "🎙️",
  "tagline": "Generate likely interview questions for any role.",
  "placeholder": "e.g. Software Engineer, mid level, Tech. Paste the JD to tailor questions.",
  "cta": "Rehearse the interview questions you're most likely to face",
  "starterPrompt": "Share your job title, experience level, industry, and (ideally) the actual job description you're interviewing for. I'll generate the questions you're most likely to face — grouped by difficulty so you can prep from warm-up to high-stakes in one pass.",
  "examples": [
   "Software Engineer, mid level, tech, React/Node JD",
   "Product Manager interview for a B2B SaaS company",
   "Marketing Analyst, entry level, retail industry"
  ],
  "buildPrompt": "Generate interview questions for the candidate and role below. Output three groups in this order:\n\n**Basic** — 7 warm-up questions: background, motivation, role fit, simple role-specific basics.\n\n**Medium** — 5 role-relevant technical/functional questions, scenario-based or skill-probing, at the candidate's experience level.\n\n**Hard** — 3 high-stakes questions: system design / case studies / deep trade-offs / leadership + ambiguity at senior levels / edge-case technical for mid-level.\n\nRules:\n- Tailor questions to the job title, experience level, industry, and any JD text provided.\n- Behavioral + technical mix at Medium and Hard levels.\n- No answers or explanations — questions only, as a numbered list under each heading.\n- No emoji.\n- No preamble.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me prepare for likely interview questions.",
  "optionsKind": null,
  "card": "showInterviewPrep"
 },
 {
  "slug": "resume-action-verbs",
  "name": "Action Verbs Generator",
  "context": "resume_action_verbs",
  "emoji": "💪",
  "tagline": "Find strong action verbs for resume writing.",
  "placeholder": "e.g. Provide a list of action verbs with examples for Management",
  "cta": "Swap tired Managed and Helped for verbs that earn the next read",
  "starterPrompt": "Tell me a role, function, or domain (e.g. Management, Engineering, Sales) and I'll surface a punchy list of action verbs — each with a one-line resume example you can drop straight in.",
  "examples": [
   "Action verbs with examples for Management",
   "Strong verbs for software engineering bullets",
   "Sales achievement verbs with examples"
  ],
  "buildPrompt": "Generate strong, ATS-friendly resume action verbs for the topic below. Rules:\n- Group verbs under 2-3 thematic headings (e.g. Leadership, Execution, Communication) when it improves clarity.\n- For each verb, include a one-line example bullet showing how to use it on a resume.\n- Aim for 12-20 verbs total. Never repeat a verb.\n- Avoid weak filler (\"Helped\", \"Did\", \"Worked on\", \"Responsible for\").\n- No preamble, no closing remarks.\n\n{IB}\n\nInput:\n{INPUT}",
  "defaultPrompt": "Help me find stronger action verbs for my resume.",
  "optionsKind": "action-verbs",
  "card": "showOptions"
 }
];

export const toolBySlug = (slug: string | null | undefined) => FREE_TOOLS.find((t) => t.slug === slug) ?? null;
export function buildPrompt(slug: string, input: string): string | null {
  const t = toolBySlug(slug);
  return t ? t.buildPrompt.replace("{IB}", IB).replace("{INPUT}", input) : null;
}

export const OPTION_KIND_LABELS: Record<OptionsKind, string> = {
  "resume-bullets": "Resume bullet points", "resume-summary": "Resume summary", "resume-skills": "Skills", "resume-objective": "Career objective",
  "resume-headline": "Resume headline", "linkedin-headline": "LinkedIn headline", "linkedin-summary": "LinkedIn About", bio: "Bio", synonyms: "Synonyms", "action-verbs": "Action verbs",
};
export const OPTION_KINDS = Object.keys(OPTION_KIND_LABELS) as OptionsKind[];

export type Refine = { label: string; instruction: string };
const SHORTER = { label: "Shorter", instruction: "Make them shorter and punchier." };
const METRICS = { label: "Add metrics", instruction: "Add concrete numbers and measurable results." };
export const REFINES: Record<string, Refine[]> = {
  default: [SHORTER, { label: "More formal", instruction: "Make the tone more formal and professional." }, METRICS],
  "linkedin-headline": [SHORTER, { label: "Less corporate", instruction: "Make them sound more human and less corporate." }, { label: "Lead with specialism", instruction: "Lead with my specialism rather than my job title." }],
  "linkedin-summary": [{ label: "Shorter", instruction: "Make it shorter." }, { label: "First person", instruction: "Rewrite it in the first person." }, { label: "More story", instruction: "Open with more of a personal story." }],
  "resume-bullets": [METRICS, { label: "Stronger verbs", instruction: "Lead each bullet with a stronger action verb." }, { label: "Shorter", instruction: "Cut each bullet to one line." }],
};
export const TRY_AGAIN = "Generate a different set of options, distinct from the last ones.";

export const FEATURES: Feature[] = [
 {
  "id": "ats-checker",
  "name": "ATS Score Checker",
  "oneLiner": "Scores your resume the way an applicant tracking system reads it, and lists what to fix.",
  "benefits": [
   "An overall score with the exact checks you failed",
   "Keyword match against a specific job description",
   "Fix-with-AI on any issue it finds"
  ],
  "relevantWhen": "the user asks how good their resume is, whether it will pass ATS, why they are not hearing back, or pastes a job description to compare against",
  "href": "/dashboard?task=check_ats_score"
 },
 {
  "id": "tailored-resume",
  "name": "Build Tailored Resume",
  "oneLiner": "Rewrites a whole resume against one job posting, so every section speaks to that role.",
  "benefits": [
   "Rewrites every section, not just keywords",
   "Keeps your original resume untouched",
   "Built from a saved resume or a fresh upload"
  ],
  "relevantWhen": "the user has a specific job in mind, pastes a job description, or asks how to match their resume to a role",
  "href": "/dashboard?task=tailor_my_resume"
 },
 {
  "id": "jobs-autopilot",
  "name": "Jobs Matched to You",
  "oneLiner": "Scores new job postings against your profile every day and explains why each one matched.",
  "benefits": [
   "Fresh matches daily, ranked against your profile",
   "See exactly why a job matched before you apply",
   "Tailor a resume for any match in one click"
  ],
  "relevantWhen": "the user is looking for roles, asks where to apply, or has just finished improving their resume and needs somewhere to send it",
  "href": "/dashboard/jobs"
 },
 {
  "id": "mock-interview",
  "name": "Mock Interviews",
  "oneLiner": "A full AI interview for your target role, with a written feedback report.",
  "benefits": [
   "Questions drawn from your resume and target role",
   "Feedback on each answer, not just a score",
   "Practise as many rounds as you like"
  ],
  "relevantWhen": "the user asks about interview questions, interview preparation, or how to answer something",
  "href": "/dashboard/mock-interview?task=start_mock_interview"
 },
 {
  "id": "linkedin-optimizer",
  "name": "Optimize Your LinkedIn",
  "oneLiner": "Reviews your entire LinkedIn profile in place — headline, About, experience and skills.",
  "benefits": [
   "Goes well beyond the headline",
   "Suggestions appear directly on linkedin.com",
   "Works section by section, at your pace"
  ],
  "relevantWhen": "the user worked on any LinkedIn field (headline, About, summary) or asks about their LinkedIn profile",
  "href": "/dashboard?task=optimize_linkedin"
 },
 {
  "id": "linkedin-import",
  "name": "Import from LinkedIn",
  "oneLiner": "Turns your LinkedIn profile into a structured, editable resume.",
  "benefits": [
   "No retyping — your profile becomes a resume",
   "Fully editable afterwards",
   "A fast way to get a first resume in"
  ],
  "relevantWhen": "the user has no resume yet but has a LinkedIn profile, or asks how to start quickly",
  "href": "/dashboard?task=import_linkedin"
 },
 {
  "id": "cover-letter",
  "name": "Cover Letter Generator",
  "oneLiner": "Writes a cover letter from your resume and the job you are applying to.",
  "benefits": [
   "Draws on your real resume, not a template",
   "Written for one specific posting",
   "Editable in the cover letter builder"
  ],
  "relevantWhen": "the user mentions a cover letter, or is applying to a specific job",
  "href": "/dashboard?task=build_cover_letter"
 },
 {
  "id": "cover-letter-checker",
  "name": "Cover Letter Checker",
  "oneLiner": "Reviews and scores a cover letter you have already written.",
  "benefits": [
   "Scores tone, structure and relevance",
   "Names what to change, line by line",
   "Works on a letter written anywhere"
  ],
  "relevantWhen": "the user already has a cover letter and wants it reviewed rather than written",
  "href": "/dashboard?task=cover_letter_checker"
 },
 {
  "id": "resignation-letter",
  "name": "Resignation Letter Generator",
  "oneLiner": "Drafts a professional resignation letter from your role, reason and notice period.",
  "benefits": [
   "Keeps the tone professional whatever the reason",
   "Ready to edit and download",
   "Takes about a minute"
  ],
  "relevantWhen": "the user mentions quitting, resigning, or leaving their job",
  "href": "/dashboard?task=build_resignation_letter"
 },
 {
  "id": "resume-builder",
  "name": "Resume Builder",
  "oneLiner": "The full editor — sections, templates, colours, and PDF download.",
  "benefits": [
   "Edit every section with AI help inline",
   "Switch templates without losing content",
   "Download a clean, ATS-safe PDF"
  ],
  "relevantWhen": "the user wants to apply generated content to a real resume, or asks to build or edit one",
  "href": "/dashboard?task=build_resume"
 },
 {
  "id": "my-resumes",
  "name": "My Resumes",
  "oneLiner": "Every resume you have built, ready to open, duplicate or download.",
  "benefits": [
   "All your versions in one place",
   "Duplicate before you tailor",
   "Download any of them"
  ],
  "relevantWhen": "the user refers to a resume they already made, or asks where their resumes are",
  "href": "/dashboard/resumes"
 },
 {
  "id": "resume-gpt",
  "name": "AI Assistant",
  "oneLiner": "Build, tailor and review a resume entirely by chatting, with the resume live beside you.",
  "benefits": [
   "Edits your actual resume as you talk",
   "Runs the ATS check without leaving the chat",
   "Good for open-ended \"make this better\" work"
  ],
  "relevantWhen": "the user wants hands-on help across a whole resume rather than one field, or keeps asking for more edits",
  "href": "/assistant"
 },
 {
  "id": "job-tracker",
  "name": "Job Tracker",
  "oneLiner": "Tracks every application and its status, with the resume you sent attached.",
  "benefits": [
   "Know what you sent where",
   "Track status from applied to offer",
   "Resume and cover letter attached per role"
  ],
  "relevantWhen": "the user is applying to several roles or asks how to keep track of applications",
  "href": "/dashboard/jobs?tab=tracker"
 },
 {
  "id": "profile",
  "name": "Your Profile",
  "oneLiner": "Your career details in one place — it powers job matching and building a resume from scratch.",
  "benefits": [
   "Fill it once, reuse it everywhere",
   "Unlocks better job matches",
   "Build a resume from it in one click"
  ],
  "relevantWhen": "the user had to type details we should already know, or wants better job matches",
  "href": "/dashboard/profile"
 }
];
export const featureById = (id: string) => FEATURES.find((f) => f.id === id) ?? null;

export const NEXT_STEPS: Record<string, NextStep[]> = {
 "linkedin-headline-generator": [
  {
   "featureId": "linkedin-import",
   "title": "Turn your LinkedIn into a resume",
   "blurb": "Your profile becomes an editable resume. No retyping."
  },
  {
   "featureId": "linkedin-optimizer",
   "title": "Fix the rest of your profile",
   "blurb": "Your About, experience and skills get the same treatment, on LinkedIn itself."
  }
 ],
 "linkedin-summary-generator": [
  {
   "featureId": "linkedin-import",
   "title": "Turn your LinkedIn into a resume",
   "blurb": "Your profile becomes an editable resume. No retyping."
  },
  {
   "featureId": "linkedin-optimizer",
   "title": "Fix the rest of your profile",
   "blurb": "Headline, experience and skills, reviewed on LinkedIn itself."
  }
 ],
 "resume-summary-generator": [
  {
   "featureId": "ats-checker",
   "title": "Check this resume's ATS score",
   "blurb": "28 checks on the file you just uploaded, with a fix for each."
  },
  {
   "featureId": "resume-builder",
   "title": "Open it in the builder",
   "blurb": "Your resume, editable, with the new summary ready to paste in.",
   "needs": "upload",
   "carriesWork": true,
   "ask": "Help me put one of these summaries on a resume."
  },
  {
   "featureId": "tailored-resume",
   "title": "Aim it at one job",
   "blurb": "Rewrites the whole resume against a posting you paste in."
  }
 ],
 "resume-headline-generator": [
  {
   "featureId": "ats-checker",
   "title": "Check this resume's ATS score",
   "blurb": "28 checks on the file you just uploaded, with a fix for each."
  },
  {
   "featureId": "resume-builder",
   "title": "Open it in the builder",
   "blurb": "Your resume, editable, with the new headline ready to paste in.",
   "needs": "upload",
   "carriesWork": true,
   "ask": "Help me put one of these headlines on a resume."
  },
  {
   "featureId": "tailored-resume",
   "title": "Aim it at one job",
   "blurb": "Rewrites the whole resume against a posting you paste in."
  }
 ],
 "resume-objective-generator": [
  {
   "featureId": "ats-checker",
   "title": "Check this resume's ATS score",
   "blurb": "28 checks on the file you just uploaded, with a fix for each."
  },
  {
   "featureId": "resume-builder",
   "title": "Open it in the builder",
   "blurb": "Your resume, editable, with the new objective ready to paste in.",
   "needs": "upload",
   "carriesWork": true,
   "ask": "Help me put one of these objectives on a resume."
  },
  {
   "featureId": "tailored-resume",
   "title": "Aim it at one job",
   "blurb": "Rewrites every section against the role you want."
  }
 ],
 "resume-bullet-point-generator": [
  {
   "featureId": "ats-checker",
   "title": "Check this resume's ATS score",
   "blurb": "28 checks on the file you just uploaded, with a fix for each."
  },
  {
   "featureId": "resume-builder",
   "title": "Open it in the builder",
   "blurb": "Your resume, editable, with the new bullets ready to paste in.",
   "needs": "upload",
   "carriesWork": true,
   "ask": "Help me put these bullet points on a resume."
  },
  {
   "featureId": "tailored-resume",
   "title": "Aim it at one job",
   "blurb": "Rewrites every bullet against the posting you paste in."
  }
 ],
 "resume-skills-generator": [
  {
   "featureId": "ats-checker",
   "title": "Check this resume's ATS score",
   "blurb": "28 checks on the file you just uploaded, with a fix for each."
  },
  {
   "featureId": "resume-builder",
   "title": "Open it in the builder",
   "blurb": "Your resume, editable, with the new skills section ready to paste in.",
   "needs": "upload",
   "carriesWork": true,
   "ask": "Help me put these skills on a resume."
  },
  {
   "featureId": "tailored-resume",
   "title": "Aim it at one job",
   "blurb": "Rewrites the whole resume against the posting you paste in."
  }
 ],
 "bio-generator": [
  {
   "featureId": "linkedin-import",
   "title": "Turn your LinkedIn into a resume",
   "blurb": "Your profile becomes an editable resume. No retyping."
  },
  {
   "featureId": "linkedin-optimizer",
   "title": "Use it on LinkedIn",
   "blurb": "Reviews your whole profile, on LinkedIn itself."
  }
 ],
 "job-description-keyword-finder": [
  {
   "featureId": "tailored-resume",
   "title": "Tailor your resume to this posting",
   "blurb": "Rewrites every section against the keywords you just found."
  },
  {
   "featureId": "ats-checker",
   "title": "See how your resume scores",
   "blurb": "An ATS score, with the exact checks you failed."
  }
 ],
 "resume-keyword-scanner": [
  {
   "featureId": "ats-checker",
   "title": "See the full report on this resume",
   "blurb": "28 checks on the file you just uploaded, with a fix for each."
  },
  {
   "featureId": "tailored-resume",
   "title": "Close the gaps",
   "blurb": "Rewrites your resume against this posting, missing keywords included."
  }
 ]
};
