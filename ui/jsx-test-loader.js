// Test-only module hook: lets `node --test` load the app's `.jsx` files (and `.js` files that import
// them). Preloaded by the `test` script with `--import ./ui/jsx-test-loader.js`; each `.jsx` file is
// compiled with rolldown's oxc transformer to plain ESM using React's automatic JSX runtime.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { transformSync } from "rolldown/utils";

/**
 * Sync load hook: a `file:` URL ending in `.jsx` is read, transformed and returned as an ES module;
 * every other URL goes to the next loader unchanged. A transform error fails the import loudly.
 * @type {import("node:module").LoadHookSync}
 */
function load(url, context, nextLoad) {
  const { pathname } = new URL(url);
  if (!url.startsWith("file:") || !pathname.endsWith(".jsx")) return nextLoad(url, context);
  const filename = fileURLToPath(url);
  const out = transformSync(filename, readFileSync(filename, "utf8"), {
    lang: "jsx",
    sourceType: "module",
    jsx: { runtime: "automatic" },
  });
  if (out.errors.length) {
    throw new Error(`jsx-test-loader: ${filename}\n${out.errors.map(String).join("\n")}`);
  }
  return { format: "module", source: out.code, shortCircuit: true };
}

registerHooks({ load });
