import type { Hono } from "hono";
import type { Area } from "../../areas.ts";
import { mountTracker } from "./routes.ts";

/** Area "tracker": dashboard home data, job tracker, contacts, interviews, email templates (spec 04 §1.8–1.14, §2). */
export const area: Area = {
  name: "tracker",
  mount(app: Hono) { mountTracker(app); },
};
