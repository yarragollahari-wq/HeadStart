import type { Hono } from "hono";

/** An area mounts its routes under /api/... and may start crons/workers. */
export type Area = { name: string; mount: (app: Hono) => void; start?: () => void };

import { area as profile } from "./areas/profile/index.ts";
import { area as jobs } from "./areas/jobs/index.ts";
import { area as apply } from "./areas/apply/index.ts";
import { area as documents } from "./areas/documents/index.ts";
import { area as tracker } from "./areas/tracker/index.ts";
import { area as tools } from "./areas/tools/index.ts";
import { area as twin } from "./areas/twin/index.ts";
import { area as mcp } from "./areas/mcp/index.ts";
import { area as agency } from "./areas/agency/index.ts";

export const areas: Area[] = [profile, jobs, apply, documents, tracker, tools, twin, mcp, agency];
