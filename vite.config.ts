import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web client proxies the API and the session socket to the session server (server/index.ts).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/ws": { target: "ws://localhost:8787", ws: true },
    },
  },
});
