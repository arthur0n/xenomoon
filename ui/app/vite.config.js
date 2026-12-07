// Vite config for ui/app/: two pages, index.html (hub, served at /) and project.html (served at
// /app/ by each project server), built into ui/app/dist/ (git-ignored) with relative URLs. Both
// pages get the font links of ui/index.html at build time; the hub also gets the XenomoonForge
// tokens (the :root block of ui/agent-ui.css), the project page imports the whole stylesheet.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { tokenBlock } from "./src/core/tokens.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const UI_CSS = fileURLToPath(new URL("../agent-ui.css", import.meta.url));
const UI_HTML = fileURLToPath(new URL("../index.html", import.meta.url));
const HUB_CSS = fileURLToPath(new URL("./src/pages/hub/hub.css", import.meta.url));

/** The Google Fonts stylesheet URL of ui/index.html (entities decoded); throws when there is none.
 * @param {string} html @returns {string} */
export function fontsHref(html) {
  const m = /href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)"/.exec(html);
  if (!m?.[1]) throw new Error("hub build: no Google Fonts link in ui/index.html");
  return m[1].replaceAll("&amp;", "&");
}

/** @returns {import("vite").Plugin} */
const xenomoonIdentity = () => ({
  name: "xenomoon-identity",
  transformIndexHtml: (_html, ctx) => {
    /** @type {import("vite").HtmlTagDescriptor[]} */
    const tags = [
      { tag: "link", attrs: { rel: "preconnect", href: "https://fonts.googleapis.com" } },
      {
        tag: "link",
        attrs: { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "anonymous" },
      },
      {
        tag: "link",
        attrs: { rel: "stylesheet", href: fontsHref(fs.readFileSync(UI_HTML, "utf8")) },
      },
    ];
    // The project page imports the whole agent-ui.css, :root included: no token block there.
    if (path.basename(ctx.filename) === "project.html") return tags;
    tags.push({
      tag: "style",
      children: tokenBlock(fs.readFileSync(UI_CSS, "utf8"), fs.readFileSync(HUB_CSS, "utf8")),
      injectTo: "head",
    });
    return tags;
  },
});

export default defineConfig({
  root: ROOT,
  base: "./",
  plugins: [react(), xenomoonIdentity()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: { index: path.join(ROOT, "index.html"), project: path.join(ROOT, "project.html") },
    },
  },
});
