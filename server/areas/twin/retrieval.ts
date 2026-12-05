/**
 * Retrieval for Twinny answers: Okapi BM25 over a per-twin corpus of resume passages, facts, story facts and
 * source passages (files, notes, links). Chosen over embeddings because it needs no extra provider, is
 * deterministic in tests, and the corpora are small (a few hundred to a few thousand passages per twin).
 * Tokens are lower-cased, de-accented, stop-word filtered and lightly stemmed; bigrams of adjacent tokens are
 * added so phrases ("document summarizer") outrank scattered matches.
 */
export type Doc = { id: string; label: string; text: string; kind: "resume" | "fact" | "story" | "answer" | "passage" | "hiring"; boost?: number };
export type Hit = Doc & { score: number };

const STOP = new Set("a an and are as at be been but by can could did do does doing for from had has have having he her here hers him his how i if in into is it its just me more most my no nor not of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours about above after again against all am any because before below between both during each few further".split(" "));

function stem(w: string): string {
  if (w.length <= 4) return w;
  for (const [suf, rep] of [["ational", "ate"], ["ization", "ize"], ["fulness", "ful"], ["iveness", "ive"], ["ments", "ment"], ["ings", ""], ["ing", ""], ["edly", ""], ["ied", "y"], ["ies", "y"], ["ed", ""], ["ly", ""], ["es", ""], ["s", ""]] as const) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) return w.slice(0, -suf.length) + rep;
  }
  return w;
}
export function tokenize(s: string): string[] {
  const words = s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) ?? [];
  const toks = words.filter((w) => !STOP.has(w)).map(stem);
  const out = [...toks];
  for (let i = 0; i + 1 < toks.length; i++) out.push(`${toks[i]}_${toks[i + 1]}`);
  return out;
}

export function bm25(docs: Doc[], query: string, opts: { k?: number; k1?: number; b?: number } = {}): Hit[] {
  const k1 = opts.k1 ?? 1.4; const b = opts.b ?? 0.75;
  const q = [...new Set(tokenize(query))];
  if (!q.length || !docs.length) return [];
  const toks = docs.map((d) => tokenize(`${d.label} ${d.text}`));
  const avg = toks.reduce((n, t) => n + t.length, 0) / toks.length || 1;
  const df = new Map<string, number>();
  for (const t of toks) for (const w of new Set(t)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = docs.length;
  const hits: Hit[] = [];
  docs.forEach((d, i) => {
    const tf = new Map<string, number>();
    for (const w of toks[i]!) tf.set(w, (tf.get(w) ?? 0) + 1);
    let score = 0;
    for (const w of q) {
      const f = tf.get(w); if (!f) continue;
      const n = df.get(w) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks[i]!.length) / avg))) * (w.includes("_") ? 1.5 : 1);
    }
    if (score > 0) hits.push({ ...d, score: score * (d.boost ?? 1) });
  });
  return hits.sort((a, b2) => b2.score - a.score).slice(0, opts.k ?? 8);
}

/** Split long text into passages of about `size` chars on paragraph, then sentence boundaries. */
export function chunk(text: string, size = 900, overlap = 120): string[] {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const paras = clean.split(/\n\s*\n/).flatMap((p) => (p.length <= size ? [p] : p.match(/[^.!?\n]+[.!?]*\s*|\n/g) ?? [p]));
  const out: string[] = []; let cur = "";
  for (const piece of paras) {
    if ((cur + "\n" + piece).length > size && cur) {
      out.push(cur.trim());
      cur = cur.slice(Math.max(0, cur.length - overlap)).replace(/^\S*\s/, "") + " ";
    }
    if (piece.length > size) { for (let i = 0; i < piece.length; i += size - overlap) out.push(piece.slice(i, i + size).trim()); cur = ""; continue; }
    cur += (cur ? "\n" : "") + piece;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter((p) => p.length > 0);
}
