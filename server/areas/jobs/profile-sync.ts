import type { ProfileDoc } from "../../lib/profile.ts";
import { getSettingsRow, getSettings, saveSettings, deriveFromProfile, clearCtx } from "./settings.ts";

/** Spec 01 §4.1: a profile change recomputes derived fields, except those the user has overridden. */
export function onProfileChange(userId: string, doc: ProfileDoc) {
  clearCtx(userId);
  if (!getSettingsRow(userId)) return;
  const s = getSettings(userId);
  const derived = deriveFromProfile(doc) as Record<string, unknown>;
  let changed = false;
  const next: any = { ...s };
  for (const [k, v] of Object.entries(derived)) {
    if (s.user_overrides.includes(k)) continue;
    if (JSON.stringify(next[k]) !== JSON.stringify(v)) { next[k] = v; changed = true; }
    if (!next.derived_fields.includes(k)) { next.derived_fields = [...next.derived_fields, k]; changed = true; }
  }
  if (changed) saveSettings(userId, next);
}
