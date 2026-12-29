import { build, defineConfig, type Plugin } from "vite";

const evoker = "http://127.0.0.1:7778";

/** The parts of Evoker's screens that add-ons use, as one plain script with a name that stays: their frames have
 *  no origin, so they cannot load what is split into modules. */
const parts: Plugin = {
  name: "add-on-parts",
  apply: "build",
  closeBundle: async () => {
    await build({
      configFile: false,
      publicDir: false,
      logLevel: "warn",
      define: { "process.env.NODE_ENV": '"production"' },
      build: { emptyOutDir: false, lib: { entry: "src/add-on-parts.tsx", formats: ["iife"], name: "evokerParts", fileName: () => "add-on-parts.js" } },
    });
  },
};

export default defineConfig({
  plugins: [parts],
  // The page may load nothing inline (see `web.rs`).
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { main: "index.html", "add-on": "src/add-on.css" },
      // Add-ons link to their look by its name.
      output: { assetFileNames: ({ names }) => (names.includes("add-on.css") ? "add-on.css" : "assets/[name]-[hash][extname]") },
    },
  },
  server: { proxy: { "/graphql": evoker, "/own": evoker, "/me": evoker, "/artifacts": evoker, "/repositories": evoker, "/add-ons": evoker } },
});
