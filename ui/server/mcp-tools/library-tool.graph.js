// The graph refresh after a `library` write (#76, design review row 4): the AST-only
// `graphify update .` that plugin/hooks/graphify-update.sh runs, started detached in the folder
// the record was written in, only where that folder already has a graph and graphify is found.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import path from "node:path";

/**
 * Start the refresh of `dir`'s graph; returns the line the tool's result shows, or null when the
 * folder has no graph (nothing to refresh, nothing to say). Never waits for the refresh.
 * @param {string} dir
 * @returns {string | null}
 */
export function refreshGraph(dir) {
  const out = path.join(dir, "graphify-out");
  if (!existsSync(path.join(out, "graph.json"))) return null;
  if (spawnSync("sh", ["-c", "command -v graphify"], { stdio: "ignore" }).status !== 0)
    return "graph: not refreshed, the `graphify` command is not found";
  const log = openSync(path.join(out, ".update.log"), "a");
  try {
    const child = spawn("graphify", ["update", "."], {
      cwd: dir,
      detached: true,
      stdio: ["ignore", log, log],
    });
    child.on("error", () => undefined);
    child.unref();
  } finally {
    closeSync(log);
  }
  return "graph: refresh started (graphify update .)";
}
