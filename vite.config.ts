import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web client proxies the API and the session socket to the session server (server/index.ts).
// Built for GitHub Pages at pranavgudise.dev/agent-accountability/; dev stays at the root.
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/agent-accountability/" : "/",
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/ws": { target: "ws://localhost:8787", ws: true },
    },
  },
}));
