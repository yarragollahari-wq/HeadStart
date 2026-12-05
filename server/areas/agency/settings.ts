import { get, json, now, run } from "../../lib/db.ts";

/** Brand settings for the single workspace (spec 06 §5.2). Payments are not part of this build. */
export type BrandSettings = {
  name: string; logo_url: string | null; favicon_url: string | null;
  primary_color: string; secondary_color: string;
  support_email_address: string; terms_of_service_url: string; privacy_policy_url: string;
  hide_google_oauth: boolean;
  /** SSO secret (AES-GCM encrypted); only a hint is ever shown after generation. */
  jwt_key_enc?: string | null; jwt_key_hint?: string | null; jwt_key_created_at?: string | null;
};
export const DEFAULT_BRAND: BrandSettings = {
  name: "Headstart", logo_url: null, favicon_url: null,
  // Original white-label colours (spec 06 §5.4/5.5): primary 11,74,69; secondary 227,244,241.
  primary_color: "#0b4a45", secondary_color: "#e3f4f1",
  support_email_address: "", terms_of_service_url: "", privacy_policy_url: "", hide_google_oauth: false,
  jwt_key_enc: null, jwt_key_hint: null, jwt_key_created_at: null,
};
export function getBrand(): BrandSettings {
  const r = get<{ data: string }>("SELECT data FROM agency_settings WHERE id='default'");
  return { ...DEFAULT_BRAND, ...json<Partial<BrandSettings>>(r?.data, {}) };
}
export function saveBrand(patch: Partial<BrandSettings>): BrandSettings {
  const next = { ...getBrand(), ...patch };
  run("INSERT INTO agency_settings (id, data, updated_at) VALUES ('default', ?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at", JSON.stringify(next), now());
  return next;
}

// ---- theme derivation (spec 06 §5.5) ----
export function hexToRgb(hex: string): [number, number, number] | null {
  const m = hex.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
/** Relative luminance < 0.5 → dark (the original's isDark helper). */
export function isDark([r, g, b]: [number, number, number]): boolean {
  const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) < 0.5;
}
const mixWhite = ([r, g, b]: [number, number, number], a: number): [number, number, number] => [r, g, b].map((c) => Math.round(255 - (255 - c) * a)) as [number, number, number];
const trip = (c: [number, number, number]) => c.join(", ");

/**
 * CSS variable overrides from the brand colours. Primary drives every "active" surface, the CTA and the star;
 * tints are 10% / 5% mixes with white (matches the original: #0b4a45 → 231,237,236 / 243,246,246).
 */
export function themeVars(b: Pick<BrandSettings, "primary_color" | "secondary_color">): Record<string, string> {
  const p = hexToRgb(b.primary_color) ?? hexToRgb(DEFAULT_BRAND.primary_color)!;
  const s = hexToRgb(b.secondary_color) ?? hexToRgb(DEFAULT_BRAND.secondary_color)!;
  const text = isDark(p) ? "255, 255, 255" : "0, 0, 0";
  const vars: Record<string, string> = {};
  for (const k of ["brand-primary", "header-active-background", "dashboard-active-background", "documents-active-background", "jobtracker-active-background", "jobtracker-star", "builder-active-background", "autopilot-active-background", "upgrade-cta-background", "resume-active-background", "coverletter-active-background", "resignation-active-background"]) vars[`--${k}`] = trip(p);
  for (const k of ["header-active-text", "dashboard-active-text", "documents-active-text", "jobtracker-active-text", "autopilot-active-text", "upgrade-cta-text", "builder-active-text", "resume-active-text", "coverletter-active-text", "resignation-active-text"]) vars[`--${k}`] = text;
  vars["--autopilot-tint"] = trip(mixWhite(p, 0.1));
  vars["--autopilot-tint-soft"] = trip(mixWhite(p, 0.05));
  vars["--loading-spinner"] = trip(s);
  return vars;
}
