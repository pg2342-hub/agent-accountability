import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web client proxies the API and the session socket to the session server (server/index.ts).
// The demo build is for GitHub Pages at pranavgudise.dev/agent-accountability/; the hosted build
// (npm run build:hosted, served by the session server) and dev stay at the root.
export default defineConfig(({ command }) => ({
  base: command === "build" && process.env.VITE_RUNTIME !== "server" ? "/agent-accountability/" : "/",
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/ws": { target: "ws://localhost:8787", ws: true },
    },
  },
}));
