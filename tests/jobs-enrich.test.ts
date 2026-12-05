import { app, mock, client, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSalary, annualUsdMinor, detectRemote, detectSeniority, detectEmployment, parseYears, detectEducation, detectSponsorship, detectClearance, detectWorkAuth, skillsFrom, htmlToText, sections } from "../server/areas/jobs/enrich.ts";
import { parseLocation, locationTokens, normalizeLocationToken, splitLocations } from "../server/areas/jobs/locations.ts";
import { classifyTitle, expandRoles, CATALOG, ROLES, nameMatches } from "../server/areas/jobs/taxonomy.ts";
import { extractSkills, canonicalSkill, skillKey } from "../server/areas/jobs/skills.ts";
void app; void mock; void client; void signedIn;

test("salary text → minor units + interval", () => {
  assert.deepEqual(parseSalary("The base salary range is $120,000 - $150,000 per year."), { min: 12_000_000, max: 15_000_000, currency: "USD", interval: "year" });
  assert.deepEqual(parseSalary("Pay: $120k–$150k"), { min: 12_000_000, max: 15_000_000, currency: "USD", interval: "year" });
  assert.deepEqual(parseSalary("£45,000 to £55,000 per annum"), { min: 4_500_000, max: 5_500_000, currency: "GBP", interval: "year" });
  assert.deepEqual(parseSalary("€60.000 - €75.000 jährlich"), { min: 6_000_000, max: 7_500_000, currency: "EUR", interval: "year" });
  assert.deepEqual(parseSalary("$25 - $30 per hour"), { min: 2500, max: 3000, currency: "USD", interval: "hour" });
  assert.deepEqual(parseSalary("Starting pay $22.50/hr"), { min: 2250, max: null, currency: "USD", interval: "hour" });
  assert.deepEqual(parseSalary("CTC 12 - 18 LPA (INR)"), { min: 120_000_000, max: 180_000_000, currency: "INR", interval: "year" });
  assert.equal(parseSalary("5-7 years of experience required"), null, "years are never pay");
  assert.equal(parseSalary("We raised $50M in funding"), null);
  assert.equal(parseSalary("We have 120,000 customers"), null, "no currency, no pay");
  // Annualised USD: hour × 2080, month × 12, FX for other currencies.
  assert.equal(annualUsdMinor({ min: 2500, max: 3000, currency: "USD", interval: "hour" }), 3000 * 2080);
  assert.equal(annualUsdMinor({ min: 400_000, max: 500_000, currency: "USD", interval: "month" }), 6_000_000);
  assert.equal(annualUsdMinor({ min: null, max: 10_000_000, currency: "EUR", interval: "year" }), 10_800_000);
});

test("work style, level, employment type, years, education", () => {
  assert.equal(detectRemote({ title: "Engineer", locations: ["Remote - US"], text: "" }), "remote");
  assert.equal(detectRemote({ title: "Engineer (Hybrid)", locations: ["Austin, TX"], text: "" }), "hybrid");
  assert.equal(detectRemote({ hint: "OnSite", title: "Engineer", locations: [], text: "fully remote" }), "onsite");
  assert.equal(detectRemote({ title: "Engineer", locations: ["Austin, TX"], text: "This role is hybrid, 3 days a week in office." }), "hybrid");
  assert.equal(detectRemote({ title: "Engineer", locations: ["Austin, TX"], text: "We are a remote-first company." }), "remote");
  assert.equal(detectRemote({ title: "Engineer", locations: ["Austin, TX"], text: "Great team." }), "unknown");
  assert.equal(detectSeniority("Senior Software Engineer"), "senior");
  assert.equal(detectSeniority("Sr. Data Analyst"), "senior");
  assert.equal(detectSeniority("Staff Engineer, Platform"), "staff");
  assert.equal(detectSeniority("Staff Accountant"), null, "staff accountant is not staff level");
  assert.equal(detectSeniority("Software Engineer II"), "mid");
  assert.equal(detectSeniority("Junior Designer"), "entry");
  assert.equal(detectSeniority("Software Engineering Intern, Summer 2027"), "intern");
  assert.equal(detectSeniority("Director of Product"), "director");
  assert.equal(detectSeniority("VP, Engineering"), "executive");
  assert.equal(detectSeniority("Partner Manager"), null);
  assert.equal(detectSeniority("Principal Product Manager"), "principal");
  assert.equal(detectSeniority("Product Manager", { yearsMin: 6 }), "senior", "falls back to years");
  assert.equal(detectSeniority("Engineer", { hint: "mid_senior_level" }), "senior");
  assert.equal(detectEmployment("Part-time Barista", ""), "part_time");
  assert.equal(detectEmployment("Data Engineer (Contract)", ""), "contract");
  assert.equal(detectEmployment("Engineer", "This is a full-time position."), "full_time");
  assert.deepEqual(parseYears("You have 5+ years of experience building APIs."), { min: 5, max: null });
  assert.deepEqual(parseYears("3-5 years of professional experience"), { min: 3, max: 5 });
  assert.deepEqual(parseYears("At least three years experience in sales"), { min: 3, max: null });
  assert.deepEqual(parseYears("Founded over 20 years ago, we have 10,000 customers."), { min: null, max: null });
  assert.equal(detectEducation("Bachelor's degree in Computer Science required; Master's preferred."), "bachelor");
  assert.equal(detectEducation("PhD in Machine Learning"), "doctorate");
  assert.equal(detectEducation("High school diploma or GED"), "high_school");
  assert.equal(detectEducation("No degree required — show us what you've built."), "none");
  assert.equal(detectEducation("Great benefits."), null);
});

test("sponsorship, clearance and work authorisation signals", () => {
  assert.equal(detectSponsorship("We are unable to sponsor visas for this role."), false);
  assert.equal(detectSponsorship("Candidates must be authorized to work without sponsorship."), false);
  assert.equal(detectSponsorship("Visa sponsorship is available for this position."), true);
  assert.equal(detectSponsorship("We offer relocation and visa support."), true);
  assert.equal(detectSponsorship("We love dogs."), null);
  assert.equal(detectClearance("Must hold an active TS/SCI clearance."), true);
  assert.equal(detectClearance("Clearance sale on all items"), false);
  assert.equal(detectWorkAuth("You must be legally authorized to work in the United States."), true);
});

test("skills dictionary: synonyms, required vs nice to have, ambiguous words", () => {
  assert.equal(canonicalSkill("js"), "JavaScript");
  assert.equal(canonicalSkill("k8s"), "Kubernetes");
  assert.equal(skillKey("Postgres"), skillKey("PostgreSQL"));
  assert.deepEqual(extractSkills("We use React, Node.js and PostgreSQL on AWS with k8s."), ["React", "Node.js", "PostgreSQL", "AWS", "Kubernetes"]);
  assert.ok(extractSkills("Languages: Python, R, SQL").includes("R"));
  assert.ok(!extractSkills("Ready to go to market? Raise a Series C, then excel.").some((s) => ["Go", "C", "Excel", "R"].includes(s)));
  assert.ok(extractSkills("Experience with Go, Rust and C++").includes("Go"));
  const text = htmlToText("<p>About the role</p><h3>Requirements</h3><ul><li>Python and SQL</li><li>Airflow</li></ul><h3>Nice to have</h3><ul><li>Kafka</li><li>dbt</li></ul><h3>Benefits</h3><ul><li>Health insurance</li><li>401(k)</li></ul>");
  const s = skillsFrom("Data Engineer", text);
  assert.deepEqual(s.required, ["Python", "SQL", "Airflow"]);
  assert.deepEqual(s.preferred, ["Kafka", "dbt"]);
  assert.deepEqual(sections(text).benefits, ["Health insurance", "401(k)"]);
});

test("location strings → tokens (city, region, country, area)", () => {
  const sf = parseLocation("San Francisco, CA");
  assert.deepEqual([sf.city, sf.region, sf.country], ["San Francisco", "us-ca", "us"]);
  const to = parseLocation("Toronto, ON, CA");
  assert.deepEqual([to.city, to.region, to.country], ["Toronto", "ca-on", "ca"]);
  assert.equal(parseLocation("Dublin, CA").country, "us");
  assert.equal(parseLocation("Dublin, Ireland").country, "ie");
  assert.equal(parseLocation("Remote - US").remote, true);
  assert.equal(parseLocation("Remote - US").country, "us");
  assert.equal(parseLocation("3 Locations").is_count, true);
  assert.deepEqual(splitLocations("San Francisco, CA • New York, NY • United States"), ["San Francisco, CA", "New York, NY", "United States"]);
  assert.ok(locationTokens([parseLocation("Remote (EMEA)")]).includes("emea"));
  assert.ok(locationTokens([parseLocation("Berlin, Germany")]).includes("europe"));
  assert.deepEqual(normalizeLocationToken("Bangalore"), ["bengaluru-in"]);
  assert.deepEqual(normalizeLocationToken("USA"), ["us"]);
  assert.deepEqual(normalizeLocationToken("California"), ["us-ca"]);
});

test("role taxonomy: CC-GG-RR ids, classification, search, expansion", () => {
  for (const c of CATALOG) { assert.match(c.category_id, /^\d{2}$/); for (const g of c.groups) { assert.match(g.group_id, /^\d{2}-\d{2}$/); for (const r of g.roles) assert.match(r.role_id, /^\d{2}-\d{2}-\d{2}$/); } }
  assert.ok(CATALOG.length >= 15 && ROLES.size >= 100, "broad catalog");
  const name = (t: string) => ROLES.get(classifyTitle(t) ?? "")?.role_name;
  assert.equal(name("Senior Software Engineer, Backend"), "Backend Engineer");
  assert.equal(name("Software Engineer"), "Software Engineer");
  assert.equal(name("Staff Frontend Engineer (React)"), "Frontend Engineer");
  assert.equal(name("Registered Nurse - ICU Nights"), "Registered Nurse");
  assert.equal(name("Product Marketing Manager"), "Product Marketing Manager");
  assert.equal(name("Customer Service Representative"), "Customer Support Representative");
  assert.equal(name("Enterprise Account Executive"), "Account Executive");
  assert.equal(name("Machine Learning Engineer, LLMs"), "Machine Learning Engineer");
  assert.equal(name("Senior Data Analyst"), "Data Analyst");
  assert.equal(name("Product Designer"), "Product Designer");
  assert.equal(name("High School Math Teacher"), "Teacher");
  assert.equal(name("Staff Accountant"), "Accountant");
  assert.equal(name("Engineering Manager, Payments"), "Engineering Manager");
  assert.equal(name("CDL Truck Driver"), "Driver");
  assert.equal(classifyTitle("Chief Vibes Wrangler"), null);
  assert.ok(nameMatches("UI/UX Designer", "ui ux"));
  assert.ok(nameMatches("Registered Nurse", "nur"));
  assert.ok(!nameMatches("Registered Nurse", "nurse driver"));
  const g = CATALOG[0]!.groups[0]!;
  assert.equal(expandRoles([], [g.group_id]).size, g.roles.length);
  assert.equal(expandRoles([], [g.group_id], [g.roles[0]!.role_id]).size, g.roles.length - 1);
});

test("location strings the way real boards write them", () => {
  const toks = (x: string) => locationTokens([parseLocation(x)]);
  assert.ok(toks("US-CA-Menlo Park").includes("menlo-park-us"));
  assert.ok(toks("GB-London").includes("london-gb"));
  assert.ok(toks("San Francisco HQ").includes("san-francisco-us"));
  assert.ok(toks("New York City Office").includes("new-york-us"));
  assert.ok(toks("Within Canada").includes("ca"));
  assert.ok(toks("Wilkes-Barre, PA").includes("wilkes-barre-us"));
  for (const x of ["In-Office", "Headquarters", "Office"]) assert.deepEqual(toks(x), [], x);
});
