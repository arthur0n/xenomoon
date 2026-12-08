import { test } from "node:test";
import assert from "node:assert/strict";
import { findPluginPaths } from "./check-plugin-paths.js";

test("a hand-built framework or pack plugin path is refused with its line and the helper to call", () => {
  const src = [
    'const agents = path.join(root, "plugin", "agents");',
    "const skills = join(fw, 'domains', name, 'plugin', 'skills');",
    "const ok = existsSync(`${fw}/plugin/templates`);",
  ].join("\n");
  const hits = findPluginPaths(src);
  assert.deepEqual(
    hits.map((h) => [h.line, h.fix.split("(")[0]]),
    [
      [1, "frameworkPluginDir"],
      [2, "domainPluginDirOf"],
      [3, "frameworkPluginDir"],
    ],
  );
});

test("the descriptor's plugin field, a message and a comment naming plugin/ are not refused", () => {
  const src = [
    'if (!isNonEmptyString(plugin)) errs.push("plugin");',
    "const packDir = path.join(frameworkDir, descriptor.plugin);",
    "console.error(`domains/${d.name}/plugin/${rel}`);",
    '// path.join(x, "plugin") is what the helper does',
    'const tpl = path.join(frameworkPluginDir(fw), "templates", "plugin.json");',
  ].join("\n");
  assert.deepEqual(findPluginPaths(src), []);
});
