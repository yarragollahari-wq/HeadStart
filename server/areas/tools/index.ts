import type { Hono } from "hono";
import type { Area } from "../../areas.ts";
import { FREE_TOOLS, FEATURES, NEXT_STEPS } from "./catalog.ts";
import { mountChat } from "./chat.ts";
import { mountMock } from "./mock.ts";
import { mountPrep } from "./prep.ts";
import { mountAnon } from "./anon.ts";

/** Area "tools": Free Tools chat, mock interviews, interview prep, the AI Assistant engine, anonymous tool runs (spec 04 §3–4). */
export const area: Area = {
  name: "tools",
  mount(app: Hono) {
    app.get("/api/tools/catalog", (c) => c.json({ tools: FREE_TOOLS, features: FEATURES, next_steps: NEXT_STEPS }));
    mountAnon(app);
    mountChat(app);
    mountMock(app);
    mountPrep(app);
  },
};
