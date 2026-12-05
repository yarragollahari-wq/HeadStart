import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const API = process.env.API_ORIGIN ?? "http://localhost:4540";
export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "web/src") } },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: {
    port: 4541,
    strictPort: true,
    // Anchored so /src/*, /signup and org slugs such as /api-team are not proxied.
    proxy: { "^/(api|mcp|t|uploads|\\.well-known)(/|$)": { target: API, changeOrigin: false } },
  },
});
