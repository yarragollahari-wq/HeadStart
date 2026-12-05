import type { Hono } from "hono";
import type { Area } from "../../areas.ts";
import { mountAccount } from "./account.ts";
import { mountProfile } from "./routes.ts";
import { mountSettings } from "./settings.ts";

/** Area "profile": sign-in (password, codes, Google), onboarding, profile, account settings, referrals, notifications. */
export const area: Area = {
  name: "profile",
  mount(app: Hono) { mountAccount(app); mountProfile(app); mountSettings(app); },
};
