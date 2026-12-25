import { defineConfig } from "vite";

const evoker = "http://127.0.0.1:7778";

export default defineConfig({
  // The page may load nothing inline (see `web.rs`).
  build: { assetsInlineLimit: 0 },
  server: { proxy: { "/graphql": evoker, "/own": evoker, "/me": evoker, "/artifacts": evoker, "/repositories": evoker } },
});
