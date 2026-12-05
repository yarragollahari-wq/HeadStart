import { spawn } from "node:child_process";
const run = (cmd, args) => spawn(cmd, args, { stdio: "inherit", shell: false });
const a = run("pnpm", ["run", "dev:server"]); const b = run("pnpm", ["run", "dev:web"]);
const stop = () => { a.kill(); b.kill(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
