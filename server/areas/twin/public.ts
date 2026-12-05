import { get, update } from "../../lib/db.ts";
import { enqueue } from "../../lib/jobs.ts";
import { getTwinRow, isBuilt, loadProfile, profileReady } from "./core.ts";
import { buildTwin } from "./build.ts";

/**
 * Cross-area contract (docs/ARCHITECTURE.md): called when the profile changes.
 * Re-learns the resume for a built twin (keeps its status), builds a first draft when the profile has a
 * role/project/school, and with `publish` publishes a twin that has never been published
 * (the profile page's "goes live by itself" flow). Never re-publishes a twin its owner took offline.
 */
export async function rebuildTwinFromProfile(userId: string, opts: { publish?: boolean } = {}): Promise<{ status: string } | null> {
  if (!profileReady(loadProfile(userId))) {
    const t = getTwinRow(userId);
    if (t?.updating) update("twins", { id: t.id }, { updating: 0 });
    return null;
  }
  try {
    const t = await buildTwin(userId, { publish: !!opts.publish });
    return { status: t.status };
  } finally {
    const t = getTwinRow(userId);
    if (t?.updating) update("twins", { id: t.id }, { updating: 0 });
  }
}

/** Debounced background rebuild: one queued job per user; a later publish request upgrades the queued one. */
export function scheduleRebuild(userId: string, opts: { publish: boolean }): void {
  const pending = get<any>("SELECT id, payload FROM jobs WHERE user_id=? AND type='twin.rebuild' AND status='queued' ORDER BY created_at DESC LIMIT 1", userId);
  if (pending) {
    if (opts.publish) update("jobs", { id: pending.id }, { payload: { userId, publish: true } });
    return;
  }
  const t = getTwinRow(userId);
  if (t && isBuilt(t)) update("twins", { id: t.id }, { updating: 1 });
  enqueue("twin.rebuild", { userId, publish: opts.publish }, { userId, runAt: new Date(Date.now() + 1500) });
}
