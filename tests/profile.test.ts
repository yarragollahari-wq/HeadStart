import { app, mock, signedIn } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { completeness, moveEntry, removeEntry, withLegacyAuthorization, employmentMissing } from "../server/areas/profile/schema.ts";
import { getProfile, onProfileSaved } from "../server/lib/profile.ts";
import { postProcess, normDate } from "../server/areas/profile/importer.ts";

const P = "user-profile";
const personal = (o: Record<string, any> = {}) => Object.fromEntries(Object.entries({ "first-name": "Asha", "last-name": "Rao", "phone-number": "+91 1", email: "a@x.com", "job-title": "Engineer", "experience-level": "Senior", "linkedin-url": "https://linkedin.com/in/a", city: "Pune", country: "India", ...o }).map(([k, v]) => [`${P}-personal-information-${k}_0`, v]));
const work = (i: number, full = true) => Object.fromEntries(Object.entries(full ? { "company-name": "Acme", "job-title": "Dev", city: "Pune", country: "India", "from-date": "2020-01-01", "to-date": "Present" } : { "company-name": "Acme" }).map(([k, v]) => [`${P}-work-experience-${k}_${i}`, v]));
const edu = () => Object.fromEntries(Object.entries({ "institution-name": "IIT", "field-of-study": "CS", degree: "B.Tech", city: "Delhi", country: "India" }).map(([k, v]) => [`${P}-education-${k}_0`, v]));
const skills = { [`${P}-skill-category_0`]: "Languages", [`${P}-skill-values_0`]: ["Python", "SQL"] };

test("completeness follows the 4 × 25 algorithm", () => {
  assert.equal(completeness({}), 0);
  assert.equal(completeness(personal()), 25);
  assert.equal(completeness({ ...personal(), ...work(0), ...edu(), ...skills }), 100);
  // Two work entries split 25 evenly: one complete (12.5) + one with 1/6 (≈2.08).
  assert.equal(completeness({ ...personal(), ...work(0), ...work(1, false) }), Math.round(25 + 12.5 + 12.5 / 6));
  // Skill values as a comma string with a token counts; an empty array doesn't.
  assert.equal(completeness({ [`${P}-skill-category_0`]: "X", [`${P}-skill-values_0`]: "a, b" }), 25);
  assert.equal(completeness({ [`${P}-skill-category_0`]: "X", [`${P}-skill-values_0`]: [] }), 13);
  assert.equal(completeness({ ...personal({ city: "   " }) }), Math.round((8 / 9) * 25));
});

test("remove shifts later entries down; move rotates entries", () => {
  const d = { ...work(0), ...work(1), ...work(2) };
  d[`${P}-work-experience-company-name_1`] = "Beta"; d[`${P}-work-experience-company-name_2`] = "Gamma";
  const r = removeEntry(d, `${P}-work-experience`, 0);
  assert.equal(r[`${P}-work-experience-company-name_0`], "Beta");
  assert.equal(r[`${P}-work-experience-company-name_1`], "Gamma");
  assert.equal(r[`${P}-work-experience-company-name_2`], undefined);
  const m = moveEntry(d, `${P}-work-experience`, 2, 0);
  assert.deepEqual([0, 1, 2].map((i) => m[`${P}-work-experience-company-name_${i}`]), ["Gamma", "Acme", "Beta"]);
});

test("authorized countries derive the legacy US/Canada/UK fields; employment answers are validated", () => {
  const d = withLegacyAuthorization({ [`${P}-employment-information-authorized-countries_0`]: ["us", "GB", "US"] });
  assert.deepEqual(d[`${P}-employment-information-authorized-countries_0`], ["US", "GB"]);
  assert.equal(d[`${P}-employment-information-authorized_us_0`], "Yes");
  assert.equal(d[`${P}-employment-information-authorized_canada_0`], "No");
  assert.equal(d[`${P}-employment-information-authorized_uk_0`], "Yes");
  assert.ok(employmentMissing(d).includes("gender"));
});

test("import post-processing splits addresses and comma skill strings; dates normalise", () => {
  const out = postProcess({ [`${P}-personal-information-address_0`]: "12 Road, Pune, India", [`${P}-skill-values_0`]: "Go, Rust", [`${P}-personal-information-email_0`]: "" });
  assert.equal(out[`${P}-personal-information-city_0`], "Pune");
  assert.equal(out[`${P}-personal-information-country_0`], "India");
  assert.deepEqual(out[`${P}-skill-values_0`], ["Go", "Rust"]);
  assert.ok(!(`${P}-personal-information-email_0` in out));
  assert.equal(normDate("2021-3"), "2021-03-01");
  assert.equal(normDate("2019"), "2019-01-01");
  assert.equal(normDate("present"), "Present");
});

test("save stores the flat map, recounts sections, fires listeners and drops unknown keys", async () => {
  const { c, userId } = await signedIn();
  const fresh = await c.get("/api/profile");
  assert.ok(fresh.profile.sections.some((s: any) => s.code === `${P}-personal-information`));
  let heard = 0; onProfileSaved((id) => { if (id === userId) heard++; });
  const data = { ...personal(), ...work(0), ...work(1), "not-a-profile-key": 1, [`${P}-unknown-section-x_0`]: "y" };
  const r = await c.put("/api/profile", { data });
  assert.equal(r.profile.sectionsCount[`${P}-work-experience`], 2);
  assert.equal(r.completeness, 25 + 25);
  assert.equal(heard, 1);
  const stored = getProfile(userId);
  assert.ok(!("not-a-profile-key" in stored.data));
  assert.ok(!(`${P}-unknown-section-x_0` in stored.data));
  // Removing an entry lowers the count again.
  const one = Object.fromEntries(Object.entries(data).filter(([k]) => !k.endsWith("_1")));
  assert.equal((await c.put("/api/profile", { data: one })).profile.sectionsCount[`${P}-work-experience`], 1);
  const sum = await c.get("/api/profile/summary");
  assert.equal(sum.name, "Asha Rao");
  assert.equal(sum.headline, "Engineer");
});

test("chat tool /api/profile/update applies known keys only", async () => {
  const { c } = await signedIn();
  const r = await c.post("/api/profile/update", { updates: [
    { key: `${P}-personal-information-job-title_0`, value: "Staff Engineer" },
    { key: `${P}-skill-values`, value: "TypeScript, Node" },
    { key: "user-profile-nonsense-field_0", value: "x" },
  ] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.applied, [`${P}-personal-information-job-title_0`, `${P}-skill-values_0`]);
  assert.equal(r.rejected.length, 1);
  const p = await c.get("/api/profile");
  assert.deepEqual(p.profile.data[`${P}-skill-values_0`], ["TypeScript", "Node"]);
  const none = await c.post("/api/profile/update", { updates: [{ key: "bogus", value: 1 }] });
  assert.equal(none.ok, false);
});

test("clear keeps only employment information", async () => {
  const { c } = await signedIn();
  await c.put("/api/profile", { data: { ...personal(), [`${P}-employment-information-gender_0`]: "Female" } });
  const r = await c.post("/api/profile/clear");
  assert.deepEqual(Object.keys(r.profile.data), [`${P}-employment-information-gender_0`]);
  assert.equal(r.completeness, 0);
});

async function upload(c: any, name: string, content: string | Uint8Array, type = "application/pdf") {
  const fd = new FormData();
  fd.set("file", new File([content as BlobPart], name, { type }));
  const res = await app.request("/api/profile/upload", { method: "POST", body: fd, headers: { cookie: c.cookie } });
  return { status: res.status, data: await res.json() as any };
}
async function sseEvents(c: any, path: string, b: unknown) {
  const res = await app.request(path, { method: "POST", headers: { cookie: c.cookie, "content-type": "application/json" }, body: JSON.stringify(b) });
  const text = await res.text();
  return text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
}

test("résumé upload validates type and size", async () => {
  const { c } = await signedIn();
  assert.equal((await upload(c, "cv.txt", "hello", "text/plain")).data.code, "file_type");
  assert.equal((await upload(c, "cv.pdf", new Uint8Array(0))).data.code, "file_empty");
  assert.equal((await upload(c, "cv.pdf", new Uint8Array(2 * 1024 * 1024 + 1))).data.code, "file_too_large");
});

test("import streams sections from the model, keeps employment answers and saves", async () => {
  const { c } = await signedIn();
  await c.put("/api/profile", { data: { ...personal({ "first-name": "Old" }), [`${P}-employment-information-veteran_0`]: "No" } });
  const { buildDocx } = await import("./profile-fixtures.ts");
  const up = await upload(c, "cv.docx", await buildDocx("Asha Rao\nasha@example.com\nSenior Engineer at Acme 2020-Present\nSkills: Python, SQL"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(up.status, 200, JSON.stringify(up.data));
  mock.handler = (req) => {
    const prompt = JSON.stringify(req.messages);
    if (prompt.includes("contact and personal details")) return { content: JSON.stringify({ first_name: "Asha", last_name: "Rao", headline: "Senior Engineer", email: "Asha@Example.com", phone: "", city: "", country: "", address: "Pune, India", linkedin_url: "linkedin.com/in/asha", website_url: "", summary: "" }) };
    if (prompt.includes("every job")) return { content: JSON.stringify({ roles: [{ job_title: "Senior Engineer", company: "Acme", company_url: "", city: "", country: "", from: "2020-01", to: "Present", bullets: ["Built things", "• Led a team"] }] }) };
    if (prompt.includes("every education")) return { content: JSON.stringify({ schools: [] }) };
    if (prompt.includes("the skills")) return { content: JSON.stringify({ groups: [{ category: "", skills: ["Python", "SQL, Go"] }] }) };
    if (prompt.includes("certifications")) return { status: 500, error: "boom" };
    return null;
  };
  try {
    const ev = await sseEvents(c, "/api/profile/import/stream", { upload_id: up.data.data.upload_id });
    const sections = ev.filter((e) => e.type === "section" && e.state === "extracted").map((e) => e.name).sort();
    assert.deepEqual(sections, ["education", "personal-information", "skill", "work-experience"]);
    assert.ok(ev.some((e) => e.type === "section" && e.state === "failed" && e.name === "extras"));
    const done = ev.find((e) => e.type === "done");
    assert.ok(done, JSON.stringify(ev));
    const d = done.profile.data;
    assert.equal(d[`${P}-personal-information-first-name_0`], "Asha");
    assert.equal(d[`${P}-personal-information-email_0`], "asha@example.com");
    assert.equal(d[`${P}-personal-information-city_0`], "Pune");
    assert.equal(d[`${P}-personal-information-linkedin-url_0`], "https://linkedin.com/in/asha");
    assert.equal(d[`${P}-work-experience-from-date_0`], "2020-01-01");
    assert.equal(d[`${P}-work-experience-to-date_0`], "Present");
    assert.equal(d[`${P}-work-experience-description_0`], "<ul><li>Built things</li><li>Led a team</li></ul>");
    assert.deepEqual(d[`${P}-skill-values_0`], ["Python", "SQL", "Go"]);
    assert.equal(d[`${P}-skill-category_0`], "Skills");
    assert.equal(d[`${P}-employment-information-veteran_0`], "No");
    const saved = await c.get("/api/profile");
    assert.equal(saved.profile.data[`${P}-personal-information-first-name_0`], "Asha");
    // save:false only returns data (the onboarding wizard reviews it first).
    await c.put("/api/profile", { data: personal({ "first-name": "Kept" }) });
    const ev2 = await sseEvents(c, "/api/profile/import/stream", { upload_id: up.data.data.upload_id, save: false });
    assert.equal(ev2.find((e) => e.type === "done").data[`${P}-personal-information-first-name_0`], "Asha");
    assert.equal((await c.get("/api/profile")).profile.data[`${P}-personal-information-first-name_0`], "Kept");
  } finally { mock.handler = null; }
});

test("import reports unreadable files and refuses other users' uploads", async () => {
  const a = await signedIn(); const b = await signedIn();
  const { buildDocx } = await import("./profile-fixtures.ts");
  const up = await upload(a.c, "empty.docx", await buildDocx(" "), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const ev = await sseEvents(a.c, "/api/profile/import/stream", { upload_id: up.data.data.upload_id });
  assert.equal(ev.at(-1).type, "error");
  assert.equal(ev.at(-1).code, "unreadable");
  const other = await b.c.req("POST", "/api/profile/import/stream", { upload_id: up.data.data.upload_id });
  assert.equal(other.status, 404);
});

test("onboarding state: steps then complete", async () => {
  const { c } = await signedIn();
  assert.equal((await c.get("/api/onboarding")).needsOnboarding, true);
  await c.put("/api/onboarding", { step: "personal" });
  assert.equal((await c.get("/api/auth/me")).user.onboardingStep, "personal");
  const r = await c.post("/api/onboarding/complete", { data: personal() });
  assert.equal(r.completeness, 25);
  const me = await c.get("/api/auth/me");
  assert.equal(me.user.onboardingStep, "done");
  assert.ok(me.user.onboardingCompletedAt);
  await c.put("/api/onboarding", { step: "intro" });
  assert.equal((await c.get("/api/onboarding")).completed, true);
});
