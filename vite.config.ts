import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import legacy from "@vitejs/plugin-legacy";

// Relative base so the build works from any GitHub Pages sub-path (/metalflix/…)
export default defineConfig({
  base: "./",
  plugins: [
    react(),
    /**
     * Smart TV browsers are years behind: either they ignore ES modules
     * outright, or they choke on one syntax they do not know and leave a blank
     * page. The legacy build ships an ES5 bundle with its own polyfills plus a
     * nomodule loader, so those devices get a working app instead of a corpse.
     */
    legacy({
      targets: ["chrome >= 49", "safari >= 10", "firefox >= 52", "edge >= 15"],
      modernPolyfills: true,
      renderLegacyChunks: true,
    }),
  ],
  /**
   * Le player LooStream est servi par son propre service (Docker, port 7000).
   * Ce proxy reproduit le reverse proxy de production : /player et /api/…
   * restent sur la même origine, donc l'iframe est same-origin en dev aussi.
   */
  server: {
    proxy: {
      "/player": { target: "http://127.0.0.1:7000", changeOrigin: false },
      "/embed": { target: "http://127.0.0.1:7000", changeOrigin: false },
      "/api/resolve": { target: "http://127.0.0.1:7000", changeOrigin: false },
      "/api/stream": { target: "http://127.0.0.1:7000", changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    // Smart TV browsers lag years behind desktop Chrome: transpile the syntax
    // they choke on (optional chaining, ??, class fields) instead of shipping
    // ES2020 and letting the whole bundle die before React mounts.
    target: "es2015",
  },
});
