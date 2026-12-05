import { insert, now } from "../../lib/db.ts";
import { newId } from "../../lib/util.ts";
import { loadProfile } from "./service.ts";
import { completeness as score } from "./schema.ts";
export { PROFILE_SECTIONS, completeness, BUILD_RESUME_THRESHOLD, employmentMissing, sectionByCode } from "./schema.ts";
export { COUNTRIES, countryName } from "./countries.ts";

/**
 * Public API of the profile area for other areas.
 * - notify(): add an in-app notification for a user (listed at GET /api/notifications).
 * - profileCompleteness(): the 0–100 score (≥ 70 is needed to build a résumé from the profile).
 * Employment answers live under `user-profile-employment-information-<field>_0`: authorized-countries (ISO codes),
 * requires-sponsorship, gender, ethnicity (string[]), veteran, disability, lgbtq, expected-salary,
 * expected-salary-currency, expected-salary-period, current-salary, current-salary-currency, notice-period,
 * earliest-start-date, willing-to-relocate, relocation-targets. Address parts are personal extras:
 * `user-profile-personal-information-{street-address,state,postal-code,dob,nationality}_0`.
 */
export function notify(userId: string, n: { kind: string; title: string; body?: string; link?: string | null }): string {
  const id = newId("ntf");
  insert("notifications", { id, user_id: userId, kind: n.kind, title: n.title, body: n.body ?? "", link: n.link ?? null, created_at: now() });
  return id;
}
export const profileCompleteness = (userId: string) => score(loadProfile(userId).data);
