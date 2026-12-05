import { Document, Packer, Paragraph } from "docx";

/** A real .docx with one paragraph per line, for résumé-import tests. */
export async function buildDocx(text: string): Promise<Uint8Array> {
  const doc = new Document({ sections: [{ children: text.split("\n").map((l) => new Paragraph(l)) }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}

let seq = 0;
/** Register through email + password (keeps the shared OTP route under its rate limit in long test files). */
export async function registered(client: () => any, email?: string): Promise<{ c: any; userId: string; email: string; user: any }> {
  const c = client();
  const e = email ?? `pw-user${++seq}-${Date.now() % 100000}@example.com`;
  const r = await c.post("/api/account/signup", { email: e, password: "secret123", terms_accepted: true });
  const v = await c.post("/api/account/verify", { email: e, code: r.dev_code, purpose: "signup" });
  return { c, userId: v.user.id, email: e, user: v.user };
}
