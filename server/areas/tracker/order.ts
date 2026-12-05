/**
 * Job ordering inside a status column (spec 04 §2.4, the original's JobOrder module). Pure: used by the server
 * (move, create) and by the web client (optimistic drag and drop) through web/src/areas/tracker/order.ts.
 * -1 from calculateNewOrder means "no room": rebalance the column, then compute again.
 */
export const INITIAL_GAP = 1e12;
export const MAX_SAFE_ORDER = 9e15;
export const MIN_GAP = 1e3;

export type Orderable = { id: string; seq_no?: number | null; updated_at?: string | null };

export function getJobOrder(job: Orderable): number {
  return job.seq_no ?? new Date(job.updated_at ?? 0).getTime();
}

/** New jobs go to the top of the column. */
export function generateInitialOrder(jobsInStatus: Orderable[]): number {
  if (!jobsInStatus.length) return Math.floor(INITIAL_GAP / 2);
  const min = Math.min(...jobsInStatus.map((j) => j.seq_no || INITIAL_GAP));
  const max = Math.max(...jobsInStatus.map((j) => j.seq_no || 0));
  const half = Math.floor(min / 2);
  if (half > 0) return half;
  return max + INITIAL_GAP > MAX_SAFE_ORDER ? Math.floor(min + (max - min) / 2) : Math.floor(max + INITIAL_GAP);
}

export function calculateNewOrder(prev?: number | null, next?: number | null): number {
  const hasPrev = prev != null, hasNext = next != null;
  if (!hasPrev && hasNext) {
    const half = Math.floor(next / 2);
    if (next <= MIN_GAP || half <= 0 || next - half < MIN_GAP) return -1;
    return half;
  }
  if (hasPrev && !hasNext) return prev + INITIAL_GAP > MAX_SAFE_ORDER ? -1 : prev + INITIAL_GAP;
  if (hasPrev && hasNext) {
    const mid = Math.floor(prev + (next - prev) / 2);
    if (Math.abs(mid - prev) < MIN_GAP || Math.abs(next - mid) < MIN_GAP) return -1;
    return mid;
  }
  return INITIAL_GAP;
}

/** Neighbours of a drop index in a column sorted by order (excluding the dragged job). */
export function calculateOrderForPosition(sorted: Orderable[], idx: number): { prev?: number; next?: number } {
  if (!sorted.length) return {};
  if (idx <= 0) return { next: getJobOrder(sorted[0]!) };
  if (idx >= sorted.length) return { prev: getJobOrder(sorted[sorted.length - 1]!) };
  return { prev: getJobOrder(sorted[idx - 1]!), next: getJobOrder(sorted[idx]!) };
}

/** Column sort: seq_no ascending, jobs without seq_no last, ties by updated_at desc. */
export function sortColumn<T extends Orderable>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const an = a.seq_no == null, bn = b.seq_no == null;
    if (an !== bn) return an ? 1 : -1;
    if (!an && a.seq_no !== b.seq_no) return a.seq_no! - b.seq_no!;
    return new Date(b.updated_at ?? 0).getTime() - new Date(a.updated_at ?? 0).getTime();
  });
}

export function needsRebalancing(list: Orderable[]): boolean {
  const orders = list.map(getJobOrder).sort((a, b) => a - b);
  if (orders.some((o) => o > MAX_SAFE_ORDER)) return true;
  for (let i = 1; i < orders.length; i++) if (orders[i]! - orders[i - 1]! < MIN_GAP) return true;
  return false;
}

export function rebalanceJobs<T extends Orderable>(list: T[]): (T & { seq_no: number })[] {
  return sortColumn(list).map((j, i) => ({ ...j, seq_no: INITIAL_GAP * (i + 1) }));
}

/**
 * Place `job` at `index` among `column` (the target column, may include the job itself).
 * Returns the new seq_no for the job plus every other job whose seq_no changed (rebalance).
 */
export function placeJob<T extends Orderable>(column: T[], jobId: string, index: number): { seq_no: number; changed: { id: string; seq_no: number }[]; rebalanced: boolean } {
  let others = sortColumn(column.filter((j) => j.id !== jobId));
  const changed = new Map<string, number>();
  const at = Math.max(0, Math.min(index, others.length));
  let { prev, next } = calculateOrderForPosition(others, at);
  let seq = calculateNewOrder(prev, next);
  let rebalanced = false;
  if (seq === -1) {
    rebalanced = true;
    others = rebalanceJobs(others);
    for (const o of others) changed.set(o.id, o.seq_no!);
    ({ prev, next } = calculateOrderForPosition(others, at));
    seq = calculateNewOrder(prev, next);
  }
  let final = [...others.slice(0, at), { id: jobId, seq_no: seq } as Orderable, ...others.slice(at)];
  if (needsRebalancing(final)) {
    rebalanced = true;
    final = final.map((j, i) => ({ ...j, seq_no: INITIAL_GAP * (i + 1) }));
    for (const o of final) if (o.id !== jobId) changed.set(o.id, o.seq_no!);
    seq = final[at]!.seq_no!;
  }
  return { seq_no: seq, changed: [...changed].map(([id, seq_no]) => ({ id, seq_no })), rebalanced };
}
