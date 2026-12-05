import { get } from "../../lib/db.ts";

/**
 * Twinny link rules (spec 05 §2.5.1, §7.4): 3–48 chars of [a-z0-9-], no leading/trailing hyphen,
 * unique across twins, not on the reserved list. The old slug stops working at once (no redirect).
 */
export const SLUG_MIN = 3;
export const SLUG_MAX = 48;

/** Words that would collide with app routes, brand pages or look official. */
export const RESERVED_SLUGS = new Set([
  "admin", "administrator", "api", "app", "apps", "auth", "billing", "blog", "dashboard", "docs", "help", "home", "login", "logout",
  "mcp", "me", "new", "oauth", "pricing", "privacy", "profile", "public", "settings", "signin", "signup", "sign-in", "sign-up",
  "static", "status", "support", "terms", "twin", "twins", "twinny", "twinnies", "uploads", "user", "users", "www", "root", "system",
  "headstart", "hiringnow", "resumeup", "official", "staff", "team", "security", "abuse", "legal", "careers", "jobs", "about", "contact",
  "test", "null", "undefined", "anonymous", "example", "recruiter", "hr",
]);

/** Input normalisation used by the link editor (applied on every keystroke). */
export const normalizeSlugInput = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, SLUG_MAX);
/** Full normalisation before checking or saving: also strips trailing hyphens. */
export const normalizeSlug = (v: string) => normalizeSlugInput(v).replace(/-+$/, "");

export type SlugCheck = { slug: string; available: boolean; reason?: "taken" | "reserved" | "invalid" };

export function slugShapeOk(slug: string): boolean {
  return slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

/** Availability for a given twin (its own current slug counts as available). */
export function checkSlug(raw: string, ownTwinId?: string | null): SlugCheck {
  const slug = normalizeSlug(raw);
  if (raw.length > 200 || !slugShapeOk(slug)) return { slug, available: false, reason: "invalid" };
  if (RESERVED_SLUGS.has(slug)) return { slug, available: false, reason: "reserved" };
  const row = get<{ id: string }>("SELECT id FROM twins WHERE slug=?", slug);
  if (row && row.id !== ownTwinId) return { slug, available: false, reason: "taken" };
  return { slug, available: true };
}

/** Default slug from the display name ("jessica-park"), with a numeric suffix on collision. */
export function generateSlug(name: string, ownTwinId?: string | null): string {
  let base = normalizeSlug(name.normalize("NFKD").replace(/[̀-ͯ]/g, "")).slice(0, SLUG_MAX - 4).replace(/-+$/, "");
  if (base.length < SLUG_MIN) base = `${base || "my"}-twinny`.replace(/^-+/, "");
  if (RESERVED_SLUGS.has(base)) base = `${base}-twinny`;
  if (checkSlug(base, ownTwinId).available) return base;
  for (let i = 2; i < 10_000; i++) {
    const s = `${base}-${i}`;
    if (checkSlug(s, ownTwinId).available) return s;
  }
  return `${base}-${Date.now().toString(36)}`;
}
