import { defineConfig } from "vite";

const evoker = "http://127.0.0.1:7778";

export default defineConfig({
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
