/**
 * Role catalog (spec 01 §3.8): categories (CC) → groups (CC-GG) → roles (CC-GG-RR), two-digit segments.
 * Each role carries the title phrases that classify a posting into it. A phrase prefixed with "~" is weak
 * (generic titles such as "Software Engineer"), so a more specific phrase in the same title wins.
 * IDs are positional: append new categories/groups/roles at the end of their list to keep existing IDs stable.
 */
type RawRole = [name: string, phrases: string];
type RawGroup = [name: string, roles: RawRole[]];
type RawCategory = [name: string, groups: RawGroup[]];

const RAW: RawCategory[] = [
  ["Software Engineering", [
    ["Frontend & Mobile", [
      ["Frontend Engineer", "frontend; front end; ui engineer; ui developer; react developer; react engineer; angular developer; vue developer; javascript engineer; javascript developer; web developer; web engineer; typescript engineer"],
      ["iOS Engineer", "ios; ios engineer; ios developer; swift developer"],
      ["Android Engineer", "android; android engineer; android developer; kotlin developer"],
      ["Mobile Engineer", "mobile engineer; mobile developer; react native; flutter developer; mobile software engineer"],
    ]],
    ["Backend & Full-stack", [
      ["Backend Engineer", "backend; back end; server engineer; api engineer; java developer; java engineer; python developer; python engineer; golang; go engineer; ruby engineer; rails developer; ruby on rails; node engineer; nodejs developer; php developer; dotnet developer; csharp developer; scala engineer; distributed systems"],
      ["Full Stack Engineer", "full stack; fullstack"],
      ["Software Engineer", "~software engineer; ~software developer; ~software development engineer; ~programmer; ~developer; ~member of technical staff; ~sde; ~swe; ~application developer; ~applications engineer; ~engineer software"],
    ]],
    ["Infrastructure & DevOps", [
      ["DevOps Engineer", "devops; dev ops; build engineer; release engineer; ci cd"],
      ["Site Reliability Engineer", "site reliability; sre; reliability engineer"],
      ["Cloud Engineer", "cloud engineer; cloud architect; aws engineer; azure engineer; gcp engineer; cloud infrastructure"],
      ["Platform Engineer", "platform engineer; infrastructure engineer; infra engineer; production engineer; kubernetes engineer"],
      ["Network Engineer", "network engineer; network administrator; network architect; network technician"],
      ["Systems Administrator", "system administrator; systems administrator; sysadmin; it administrator; it engineer; it specialist; it manager; systems engineer"],
    ]],
    ["Embedded & Systems", [
      ["Embedded Software Engineer", "embedded; firmware"],
      ["Systems Software Engineer", "systems software; kernel; operating systems; compiler; low level; performance engineer"],
      ["Graphics Engineer", "graphics engineer; rendering engineer; gpu software; graphics programmer"],
    ]],
    ["Quality & Testing", [
      ["QA Engineer", "qa engineer; quality assurance engineer; test engineer; sdet; software engineer in test; test automation; automation engineer; qa analyst; qa tester; software tester; qa lead"],
    ]],
    ["Security Engineering", [
      ["Security Engineer", "security engineer; application security; appsec; product security; cloud security; infosec; information security; detection engineer; security architect"],
      ["Security Analyst", "security analyst; soc analyst; cyber security analyst; cybersecurity analyst; threat intelligence; incident response; security operations"],
      ["Penetration Tester", "penetration tester; pentester; red team; offensive security; ethical hacker"],
    ]],
    ["Engineering Leadership & Architecture", [
      ["Engineering Manager", "engineering manager; manager engineering; software engineering manager; manager software engineering; engineering lead; tech lead manager"],
      ["Director of Engineering", "director of engineering; engineering director; director engineering; head of engineering; vp engineering; vp of engineering; vice president engineering; vice president of engineering; cto; chief technology officer"],
      ["Solutions Architect", "solutions architect; solution architect; enterprise architect; software architect; technical architect; cloud solutions architect"],
      ["Developer Relations", "developer advocate; developer relations; devrel; developer evangelist; developer experience"],
    ]],
    ["Game Development", [
      ["Game Developer", "game developer; game engineer; gameplay; unreal engine; unity developer; game programmer; game designer; level designer"],
    ]],
  ]],
  ["Data & AI", [
    ["Data Science", [
      ["Data Scientist", "data scientist; data science; decision scientist"],
      ["Research Scientist", "research scientist; applied scientist; research engineer; ai researcher; research intern"],
      ["Quantitative Researcher", "quant; quantitative researcher; quantitative analyst; quantitative developer; quantitative trader; quant developer; quant researcher"],
    ]],
    ["Machine Learning & AI", [
      ["Machine Learning Engineer", "machine learning; ml engineer; mlops; deep learning; ai engineer; artificial intelligence; llm; nlp engineer; computer vision; applied ai; ai ml; ml infrastructure; perception engineer; generative ai; forward deployed engineer"],
    ]],
    ["Data Engineering", [
      ["Data Engineer", "data engineer; etl developer; data platform; big data; data infrastructure; data pipeline; data architect"],
      ["Analytics Engineer", "analytics engineer"],
      ["Database Administrator", "database administrator; dba; database engineer; database developer"],
    ]],
    ["Analytics & BI", [
      ["Data Analyst", "data analyst; analytics analyst; reporting analyst; insights analyst; data analytics; analytics associate; analytics specialist"],
      ["Business Intelligence Analyst", "business intelligence; bi analyst; bi developer; bi engineer; tableau developer; power bi"],
      ["Product Analyst", "product analyst; product analytics"],
    ]],
    ["Data Leadership", [
      ["Data Science Manager", "data science manager; head of data; director of data; analytics manager; head of analytics; chief data officer; director of analytics; manager data science; vp data"],
    ]],
  ]],
  ["Product", [
    ["Product Management", [
      ["Product Manager", "product manager; product owner; group product manager; senior product manager; associate product manager; apm; product management"],
      ["Technical Product Manager", "technical product manager; product manager technical; platform product manager; ai product manager; data product manager"],
      ["Director of Product", "director of product; head of product; vp product; vp of product; chief product officer; product lead; director product management"],
    ]],
    ["Program & Project Management", [
      ["Program Manager", "program manager; technical program manager; tpm; programme manager"],
      ["Project Manager", "project manager; project coordinator; project lead; pmo; scrum master; delivery manager; agile coach; project management"],
    ]],
    ["Product Operations", [
      ["Product Operations Manager", "product operations; product ops"],
    ]],
  ]],
  ["Design", [
    ["Product & UX Design", [
      ["Product Designer", "product designer; ux designer; ui designer; ui ux; ux ui; interaction designer; experience designer; user experience designer; design lead; web designer; product design"],
      ["UX Researcher", "ux researcher; user researcher; design researcher; ux research; user research"],
      ["Content Designer", "content designer; ux writer; content strategist; conversation designer"],
    ]],
    ["Visual & Brand Design", [
      ["Graphic Designer", "graphic designer; visual designer; brand designer; communication designer; marketing designer; creative designer; graphic design"],
      ["Motion Designer", "motion designer; motion graphics; animator; video editor; videographer; motion design"],
      ["Artist & Illustrator", "illustrator; 3d artist; concept artist; technical artist; character artist; environment artist; vfx artist; fx artist; texture artist; ~artist"],
      ["Creative Director", "art director; creative director; design director; head of design; vp design; design manager"],
    ]],
    ["Industrial & Spatial Design", [
      ["Industrial Designer", "industrial designer; architectural designer; interior designer; fashion designer; packaging designer; ~architect"],
    ]],
  ]],
  ["Sales", [
    ["Account Executives", [
      ["Account Executive", "account executive; sales executive; enterprise sales; sales representative; sales rep; territory manager; inside sales; outside sales; sales consultant; sales specialist; sales associate b2b; ~ae"],
    ]],
    ["Sales Development", [
      ["Sales Development Representative", "sales development; business development representative; bdr; sdr; lead generation; business development associate"],
    ]],
    ["Account Management", [
      ["Account Manager", "account manager; key account; client partner; relationship manager; account director; client manager"],
      ["Customer Success Manager", "customer success; client success; csm; customer success manager"],
    ]],
    ["Sales Engineering", [
      ["Sales Engineer", "sales engineer; solutions engineer; presales; pre sales; solutions consultant; technical account manager; value engineer"],
    ]],
    ["Sales Leadership & Operations", [
      ["Sales Manager", "sales manager; head of sales; director of sales; sales director; vp sales; vp of sales; chief revenue officer; regional sales manager; sales lead; area sales manager; country manager"],
      ["Sales Operations", "sales operations; revenue operations; revops; sales ops; deal desk; sales enablement; sales analyst"],
      ["Business Development Manager", "business development; partnerships; partner manager; alliances; channel manager; partnership manager"],
    ]],
    ["Retail & Field Sales", [
      ["Retail Sales Associate", "retail sales; sales associate; store associate; cashier; store manager; assistant store manager; retail associate; retail; merchandiser; visual merchandiser"],
      ["Real Estate Agent", "real estate agent; realtor; leasing agent; leasing consultant; property manager; real estate"],
    ]],
  ]],
  ["Marketing", [
    ["Growth & Performance Marketing", [
      ["Growth Marketer", "growth marketing; growth marketer; performance marketing; paid media; paid social; ppc; sem specialist; demand generation; user acquisition; lifecycle marketing; email marketing; crm marketing; growth manager; acquisition marketing"],
      ["SEO Specialist", "seo; search engine optimization"],
    ]],
    ["Content & Communications", [
      ["Content Marketer", "content marketing; content writer; copywriter; content manager; editor; ~writer; technical writer; content specialist; content creator; content lead"],
      ["Communications Manager", "communications; public relations; pr manager; media relations; corporate communications; internal communications; pr specialist"],
      ["Social Media Manager", "social media; community manager; influencer; social media manager; community"],
    ]],
    ["Product & Brand Marketing", [
      ["Product Marketing Manager", "product marketing; pmm; go to market; gtm"],
      ["Marketing Manager", "brand manager; brand marketing; marketing manager; marketing director; head of marketing; cmo; chief marketing officer; vp marketing; field marketing; event marketing; events manager; marketing coordinator; marketing specialist; marketing associate; marketing lead; partner marketing; ~marketing"],
    ]],
    ["Marketing Operations & Analytics", [
      ["Marketing Operations", "marketing operations; marketing ops; marketing analyst; marketing technology; marketing analytics; martech"],
    ]],
  ]],
  ["Customer Service & Support", [
    ["Customer Support", [
      ["Customer Support Representative", "customer support; customer service; customer care; call center; contact center; support specialist; support representative; support agent; client services; guest services; member services; customer service representative; customer advocate"],
      ["Technical Support Engineer", "technical support; support engineer; it support; desktop support; service desk; help desk; helpdesk; application support; support analyst"],
      ["Support Manager", "support manager; customer service manager; head of support; director of support; support lead; support operations"],
    ]],
    ["Customer Experience & Onboarding", [
      ["Implementation Specialist", "customer experience; cx specialist; onboarding specialist; implementation specialist; implementation manager; implementation consultant; onboarding manager; implementation engineer"],
    ]],
  ]],
  ["Operations", [
    ["Business Operations & Strategy", [
      ["Operations Manager", "operations manager; business operations; bizops; strategy and operations; chief of staff; general manager; operations lead; operations associate; operations analyst; operations specialist; coo; chief operating officer; operations coordinator; operations director; ~operations"],
      ["Strategy & Consulting", "strategy; corporate development; business analyst; management consultant; strategy analyst; strategy manager; ~consultant; ~associate consultant; business systems analyst"],
    ]],
    ["Supply Chain & Logistics", [
      ["Supply Chain Specialist", "supply chain; procurement; buyer; purchasing; sourcing; demand planner; inventory; supply planner; materials planner; category manager"],
      ["Logistics & Warehouse", "logistics; warehouse; fulfillment; distribution; shipping; dispatcher; forklift; picker; packer; material handler; warehouse associate; stocker"],
      ["Driver", "driver; delivery driver; truck driver; cdl; courier; chauffeur"],
    ]],
    ["Skilled Trades & Field", [
      ["Technician", "technician; maintenance; mechanic; electrician; welder; plumber; hvac; field service; field technician; installer; machinist; carpenter; service technician"],
      ["Production Worker", "manufacturing associate; production associate; assembler; machine operator; production worker; operator; assembly"],
      ["Quality Inspector", "quality engineer; quality inspector; quality control; quality assurance specialist; qc analyst; qc inspector; quality technician; quality manager"],
    ]],
    ["Administration & Facilities", [
      ["Administrative Assistant", "administrative assistant; executive assistant; office manager; ~administrative; receptionist; admin assistant; office coordinator; administrative coordinator; secretary; clerk; data entry; office assistant; administrator"],
      ["Facilities", "facilities; workplace manager; security officer; security guard; janitor; custodian; housekeeping; cleaner; facility manager"],
    ]],
  ]],
  ["Finance & Accounting", [
    ["Accounting", [
      ["Accountant", "accountant; accounting; bookkeeper; staff accountant; cpa; accounts payable; accounts receivable; billing specialist; payroll; controller; revenue accountant; tax; general ledger"],
      ["Auditor", "auditor; audit; internal audit"],
    ]],
    ["Corporate Finance", [
      ["Financial Analyst", "financial analyst; fp a; fpa; finance analyst; financial planning; finance manager; finance business partner; treasury; cfo; chief financial officer; vp finance; head of finance; finance director; ~finance"],
    ]],
    ["Investment & Banking", [
      ["Investment Professional", "investment banking; private equity; venture capital; investment analyst; investment associate; portfolio manager; asset management; wealth management; financial advisor; trader; trading; investment manager; equity research"],
      ["Banker", "banker; bank teller; teller; loan officer; mortgage; underwriter; credit analyst; branch manager; personal banker; lending; loan processor"],
    ]],
    ["Risk, Compliance & Insurance", [
      ["Risk & Compliance Analyst", "risk; compliance; aml; kyc; fraud; anti money laundering; regulatory; risk analyst; compliance officer"],
      ["Actuary", "actuary; actuarial"],
      ["Insurance Specialist", "insurance agent; claims adjuster; claims; insurance; claims specialist"],
    ]],
  ]],
  ["People & HR", [
    ["Recruiting", [
      ["Recruiter", "recruiter; talent acquisition; sourcer; recruiting coordinator; recruiting; head of talent; talent partner"],
    ]],
    ["Human Resources", [
      ["HR Business Partner", "hr business partner; hrbp; human resources; people partner; hr generalist; hr manager; people operations; people ops; hr coordinator; employee relations; chro; chief people officer; head of people; hr specialist; hr"],
      ["Compensation & Benefits", "compensation; benefits; total rewards; hris"],
      ["Learning & Development", "learning and development; l d; training manager; trainer; corporate trainer; training specialist"],
    ]],
  ]],
  ["Healthcare", [
    ["Nursing", [
      ["Registered Nurse", "registered nurse; rn; staff nurse; charge nurse; icu nurse; er nurse; travel nurse; ~nurse; nursing; clinical nurse"],
      ["Nurse Practitioner", "nurse practitioner; np; aprn; family nurse practitioner; fnp"],
      ["Licensed Practical Nurse", "licensed practical nurse; lpn; lvn; licensed vocational nurse"],
      ["Nursing Assistant", "nursing assistant; cna; certified nursing assistant; patient care technician; pct; caregiver; home health aide; personal care assistant"],
      ["Nurse Manager", "nurse manager; director of nursing; nursing supervisor; clinical nurse manager; nurse leader; chief nursing officer"],
    ]],
    ["Physicians & Pharmacy", [
      ["Physician", "physician; doctor; md; hospitalist; surgeon; psychiatrist; radiologist; anesthesiologist; pediatrician; medical director; veterinarian"],
      ["Physician Assistant", "physician assistant; pa c"],
      ["Pharmacist", "pharmacist; pharmacy technician; pharmacy; pharmacy tech"],
      ["Dental Professional", "dentist; dental hygienist; dental assistant; orthodontist; dental"],
    ]],
    ["Allied Health & Therapy", [
      ["Therapist", "physical therapist; physiotherapist; occupational therapist; speech language pathologist; speech therapist; respiratory therapist; ~therapist; physical therapy assistant"],
      ["Medical Technologist", "medical technologist; lab technician; laboratory technician; phlebotomist; radiology technologist; radiologic technologist; sonographer; mri technologist; x ray; surgical technologist; emt; paramedic"],
      ["Medical Assistant", "medical assistant; patient coordinator; patient services; medical receptionist; unit secretary; patient access"],
      ["Mental Health Professional", "counselor; psychologist; social worker; behavioral health; mental health; ~clinician; case manager; lcsw; behavior technician; rbt"],
    ]],
    ["Healthcare Administration", [
      ["Medical Coder", "medical coder; medical billing; coding specialist; health information; revenue cycle; medical records"],
      ["Healthcare Administrator", "healthcare administrator; practice manager; clinic manager; hospital administrator; care coordinator; patient care coordinator; healthcare operations"],
    ]],
    ["Clinical Research & Life Sciences", [
      ["Clinical Research Associate", "clinical research; clinical trial; clinical research associate; cra; clinical operations; regulatory affairs; medical affairs; medical science liaison; clinical data"],
      ["Lab Scientist", "~scientist; biologist; chemist; research associate; laboratory; bioinformatics; biostatistician; biotechnologist; microbiologist; immunology"],
    ]],
  ]],
  ["Education", [
    ["Teaching", [
      ["Teacher", "teacher; elementary teacher; high school teacher; math teacher; science teacher; english teacher; special education; substitute teacher; preschool; kindergarten; esl teacher; tutor; teaching assistant; paraprofessional; educator; teaching"],
      ["Professor & Lecturer", "professor; lecturer; faculty; ~instructor; adjunct; postdoctoral; postdoc; teaching fellow"],
    ]],
    ["Education Administration", [
      ["School Administrator", "school principal; assistant principal; dean; admissions; registrar; academic advisor; school counselor; education coordinator; program coordinator; student success; academic coordinator"],
      ["Instructional Designer", "curriculum; instructional designer; learning designer; education specialist; learning experience designer; course designer"],
    ]],
  ]],
  ["Legal & Policy", [
    ["Legal", [
      ["Attorney", "attorney; lawyer; counsel; general counsel; legal counsel; associate attorney; corporate counsel; solicitor; barrister; ~legal"],
      ["Paralegal", "paralegal; legal assistant; legal secretary; legal operations; contract manager; contracts manager; contracts specialist"],
    ]],
    ["Policy, Privacy & Trust", [
      ["Policy & Trust Specialist", "privacy; policy; public policy; government affairs; trust and safety; content moderator; trust safety; integrity"],
    ]],
  ]],
  ["Hospitality & Food Service", [
    ["Kitchen", [
      ["Chef & Cook", "chef; cook; line cook; sous chef; kitchen; baker; dishwasher; food service; prep cook"],
    ]],
    ["Front of House", [
      ["Server & Barista", "server; waiter; waitress; bartender; barista; host; crew member; food runner"],
      ["Hotel & Guest Services", "hotel; front desk; concierge; housekeeper; guest service agent; event coordinator; front office; reservations agent"],
      ["Restaurant Manager", "restaurant manager; kitchen manager; shift manager; shift supervisor; shift lead; food and beverage"],
    ]],
  ]],
  ["Hardware & Engineering", [
    ["Electrical & Hardware", [
      ["Hardware Engineer", "hardware engineer; electrical engineer; electronics engineer; asic; fpga; rtl; chip design; silicon; analog design; pcb; design verification; verification engineer; physical design; soc design; signal integrity"],
      ["Mechanical Engineer", "mechanical engineer; mechanical design; cad designer; mechatronics; robotics engineer; robotics; thermal engineer"],
    ]],
    ["Civil, Industrial & Process", [
      ["Civil Engineer", "civil engineer; structural engineer; construction; project engineer; site engineer; surveyor; estimator; superintendent; foreman; construction manager"],
      ["Manufacturing Engineer", "manufacturing engineer; process engineer; industrial engineer; manufacturing; production engineer manufacturing; test technician; npi engineer"],
      ["Chemical Engineer", "chemical engineer; materials engineer; materials scientist; battery engineer"],
      ["Aerospace Engineer", "aerospace engineer; avionics; propulsion; flight test; pilot; aircraft; gnc engineer; spacecraft"],
      ["Environmental & Energy Engineer", "environmental engineer; sustainability; energy engineer; solar; ehs; health and safety; safety manager; environmental"],
    ]],
  ]],
  ["Media & Entertainment", [
    ["Journalism & Production", [
      ["Journalist", "journalist; reporter; correspondent; news editor; editor in chief"],
      ["Producer", "producer; video producer; podcast producer; production assistant; photographer; content producer; showrunner"],
    ]],
  ]],
  ["Public Sector & Nonprofit", [
    ["Community & Social Services", [
      ["Program Officer", "caseworker; youth worker; community outreach; program officer; grant writer; fundraising; development officer; volunteer coordinator; program manager nonprofit; advocacy"],
    ]],
    ["Public Safety & Government", [
      ["Public Servant", "police; firefighter; public sector; civil servant; corrections officer; policy analyst; government"],
    ]],
  ]],
];

export type Role = { role_id: string; role_name: string; group_id: string; category_id: string };
export type Group = { group_id: string; group_name: string; category_id: string; roles: { role_id: string; role_name: string }[] };
export type Category = { category_id: string; category_name: string; groups: Group[] };

const pad = (n: number) => String(n).padStart(2, "0");
export const CATALOG: Category[] = RAW.map(([cn, groups], ci) => {
  const category_id = pad(ci + 1);
  return {
    category_id, category_name: cn,
    groups: groups.map(([gn, roles], gi) => {
      const group_id = `${category_id}-${pad(gi + 1)}`;
      return { group_id, group_name: gn, category_id, roles: roles.map(([rn], ri) => ({ role_id: `${group_id}-${pad(ri + 1)}`, role_name: rn })) };
    }),
  };
});
export const ROLES = new Map<string, Role>();
const ROLE_BY_NAME_INIT = new Map<string, string>();
export const GROUPS = new Map<string, Group>();
export const CATEGORIES = new Map<string, Category>();
for (const c of CATALOG) {
  CATEGORIES.set(c.category_id, c);
  for (const g of c.groups) for (const r of g.roles) if (!ROLE_BY_NAME_INIT.has(r.role_name)) ROLE_BY_NAME_INIT.set(r.role_name, r.role_id);
  for (const g of c.groups) { GROUPS.set(g.group_id, g); for (const r of g.roles) ROLES.set(r.role_id, { ...r, group_id: g.group_id, category_id: c.category_id }); }
}
export const groupOf = (roleId: string) => roleId.slice(0, 5);
export const categoryOf = (id: string) => id.slice(0, 2);
export const roleName = (id: string) => ROLES.get(id)?.role_name ?? GROUPS.get(id)?.group_name ?? CATEGORIES.get(id)?.category_name ?? id;

/** Title normalisation shared by the classifier and keyword search. */
export function normTitle(s: string): string[] {
  return s.toLowerCase()
    .replace(/c\+\+/g, " cpp ").replace(/c#/g, " csharp ").replace(/\.net\b/g, " dotnet ").replace(/node\.js/g, "nodejs").replace(/react\.js/g, "react")
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean)
    .map((w) => ABBR[w] ?? w).join(" ").split(" ");
}
const ABBR: Record<string, string> = {
  sr: "senior", jr: "junior", snr: "senior", mgr: "manager", eng: "engineer", engr: "engineer", dev: "developer", devs: "developer",
  engineers: "engineer", developers: "developer", managers: "manager", designers: "designer", nurses: "nurse", analysts: "analyst",
  sw: "software", swe: "swe", ux: "ux", ml: "ml", "ai": "ai", assoc: "associate", asst: "assistant", admin: "admin", rep: "rep", reps: "rep", acct: "account", svp: "vp", evp: "vp",
};

type Phrase = { words: string[]; role: string; score: number };
const byFirst = new Map<string, Phrase[]>();
let order = 0;
const orderOf = new Map<string, number>();
for (const c of RAW.entries()) for (const g of c[1][1].entries()) for (const r of g[1][1].entries()) {
  const id = `${pad(c[0] + 1)}-${pad(g[0] + 1)}-${pad(r[0] + 1)}`;
  orderOf.set(id, order++);
  for (let p of r[1][1].split(";").map((x) => x.trim()).filter(Boolean)) {
    const weak = p.startsWith("~"); if (weak) p = p.slice(1);
    const words = normTitle(p);
    if (!words.length) continue;
    const ph: Phrase = { words, role: id, score: words.length * 10 - (weak ? 12 : 0) };
    const l = byFirst.get(words[0]!) ?? []; l.push(ph); byFirst.set(words[0]!, l);
  }
}
/** Best role id for a title (and optional department), or null when nothing in the catalog fits. */
export function classifyTitle(title: string, department?: string | null): string | null {
  const best = match(normTitle(title));
  if (best) return best;
  const t = normTitle(title).join(" ");
  for (const [re, name] of FALLBACK) if (re.test(t)) return ROLE_BY_NAME.get(name) ?? null;
  return department ? match(normTitle(department)) : null;
}
/** Broad patterns for titles no phrase covers ("Sr Director, Payments Engineering", "Escalation Engineer"). */
const FALLBACK: [RegExp, string][] = [
  [/\b(director|head|vp|vice president)\b.*\bengineering\b/, "Director of Engineering"],
  [/\bmanager\b.*\b(engineering|software|development)\b|\b(engineering|software|development)\b.*\bmanager\b/, "Engineering Manager"],
  [/\bescalation engineer|\bsupport\b/, "Technical Support Engineer"],
  [/\barchitect\b/, "Solutions Architect"],
  [/\bsecurity\b/, "Security Engineer"],
  [/\binvestor relations\b|\bfinancial\b/, "Financial Analyst"],
  [/\bquote to (order|cash)\b|\border management\b/, "Sales Operations"],
  [/\bmarket(er|ing)\b/, "Marketing Manager"],
  [/\bsales\b/, "Account Executive"],
  [/\bprofessional services\b|\bconsulting\b/, "Strategy & Consulting"],
  [/\bdesign(er)?\b/, "Product Designer"],
  [/\bdata\b/, "Data Analyst"],
];
const ROLE_BY_NAME = ROLE_BY_NAME_INIT;
function match(w: string[]): string | null {
  let best: Phrase | null = null;
  for (let i = 0; i < w.length; i++) {
    for (const p of byFirst.get(w[i]!) ?? []) {
      if (i + p.words.length > w.length) continue;
      let ok = true;
      for (let k = 1; k < p.words.length; k++) if (w[i + k] !== p.words[k]) { ok = false; break; }
      if (!ok) continue;
      if (!best || p.score > best.score || (p.score === best.score && orderOf.get(p.role)! < orderOf.get(best.role)!)) best = p;
    }
  }
  return best && best.score > 0 ? best.role : null;
}

/** "Every query word is a prefix of some word in the name" (spec 01 §3.8 search rule). */
export function nameMatches(name: string, q: string): boolean {
  const qw = q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  if (!qw.length) return true;
  const nw = name.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  return qw.every((x) => nw.some((y) => y.startsWith(x)));
}

/** Expand role + group selections into a set of role ids (minus exclusions). */
export function expandRoles(roles: string[], groups: string[], exclude: string[] = []): Set<string> {
  const out = new Set<string>();
  for (const g of groups) {
    if (/^\d{2}$/.test(g)) { for (const gg of CATEGORIES.get(g)?.groups ?? []) for (const r of gg.roles) out.add(r.role_id); continue; }
    for (const r of GROUPS.get(g)?.roles ?? []) out.add(r.role_id);
  }
  for (const r of roles) if (ROLES.has(r)) out.add(r);
  for (const x of exclude) out.delete(x);
  return out;
}

/** Industry slugs (company-level; the seed list assigns one per company). */
export const INDUSTRIES: Record<string, string> = {
  software: "Software", ai: "Artificial intelligence", fintech: "Fintech", banking: "Banking", insurance: "Insurance", crypto: "Crypto & Web3",
  ecommerce: "E-commerce", retail: "Retail", consumer: "Consumer goods", marketplace: "Marketplaces", media: "Media", entertainment: "Entertainment",
  gaming: "Gaming", education: "Education", healthcare: "Healthcare", biotech: "Biotech", pharma: "Pharmaceuticals", medtech: "Medical devices",
  cybersecurity: "Cybersecurity", "cloud-infrastructure": "Cloud infrastructure", devtools: "Developer tools", "data-analytics": "Data & analytics",
  hardware: "Hardware", semiconductors: "Semiconductors", automotive: "Automotive", mobility: "Mobility", aerospace: "Aerospace & defense",
  logistics: "Logistics", travel: "Travel", hospitality: "Hospitality", food: "Food & beverage", "real-estate": "Real estate", energy: "Energy",
  climate: "Climate tech", telecom: "Telecom", manufacturing: "Manufacturing", consulting: "Consulting", "hr-tech": "HR tech", legal: "Legal",
  nonprofit: "Nonprofit", "marketing-tech": "Marketing tech", adtech: "Advertising tech", social: "Social media", fitness: "Health & fitness",
  government: "Government",
};
