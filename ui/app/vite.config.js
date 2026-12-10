// Vite config for ui/app/: two pages, index.html (hub, served at / by the hub) and project.html
// (served at / by each project server), built into ui/app/dist/ (git-ignored) with relative URLs.
// Both pages get the font links (src/core/fonts.js) at build time; each page loads the XenomoonForge
// tokens itself (src/core/tokens.css: index.html links it, the project page's main.jsx imports it).
// The bundle carries the build id (#132) as the compile-time constant __XENOMOON_BUILD_ID__: the id
// ui/server/core/app-build.js computes and hands over in XENOMOON_BUILD_ID, or null for a build
// started another way (npm run build:hub).
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { FONTS_HREF } from "./src/core/fonts.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

/** @returns {import("vite").Plugin} */
const xenomoonIdentity = () => ({
  name: "xenomoon-identity",
  transformIndexHtml: () => {
    /** @type {import("vite").HtmlTagDescriptor[]} */
    const tags = [
      { tag: "link", attrs: { rel: "preconnect", href: "https://fonts.googleapis.com" } },
      {
        tag: "link",
        attrs: { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "anonymous" },
      },
      { tag: "link", attrs: { rel: "stylesheet", href: FONTS_HREF } },
    ];
    return tags;
  },
});

export default defineConfig({
  root: ROOT,
  base: "./",
  plugins: [react(), xenomoonIdentity()],
  // A string value is pasted in as code (vite dist/node/chunks/node.js handleDefineValue), so it is quoted.
  define: { __XENOMOON_BUILD_ID__: JSON.stringify(process.env.XENOMOON_BUILD_ID ?? null) },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: { index: path.join(ROOT, "index.html"), project: path.join(ROOT, "project.html") },
    },
  },
});
