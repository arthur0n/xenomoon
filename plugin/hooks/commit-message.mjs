#!/usr/bin/env node
// The commit-message reader (ui/lib/commit-message.js, #5) as a one-line CLI for the shell hooks,
// so commit-parse.sh answers "how many commits", "which issue" and "which -C folder" with the
// quote-aware reader instead of sed. Reads the command on stdin and prints ONE line of JSON:
//   {"state":"issue"|"none"|"unreadable","commits":N,"dirs":["…"],"issue":N?,"why":"…"?}
// `dirs` are the decoded `-C` values of the commit's own git invocation (quotes removed, spaces
// kept), so a `-C` inside the message is never one. JSON.stringify never emits a raw newline.
// Any failure (the reader cannot be imported, lacks readCommit, or throws) prints NOTHING and exits
// non-zero; commit-parse.sh turns that into "unreadable", never into "no issue".
import { Buffer } from "node:buffer";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The framework root: the installer's recorded one (project-policy.mjs), or the in-place layout
 * (`<plugin>/hooks/../..`) when that helper cannot be loaded — the same order as
 * consequential-gate.mjs. @returns {Promise<string>} */
async function frameworkRoot() {
  try {
    const h = await import("./project-policy.mjs");
    if (typeof h.FRAMEWORK_DIR === "string" && h.FRAMEWORK_DIR) return h.FRAMEWORK_DIR;
  } catch {
    /* fall through to the in-place layout */
  }
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/** @returns {Promise<string>} */
async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

/** The one output line for a reading. @param {import("../../ui/lib/commit-message.js").CommitRead} r */
function line(r) {
  const base = { state: r.state, commits: r.commits, dirs: r.dirs };
  if (r.state === "issue") return JSON.stringify({ ...base, issue: r.issue });
  if (r.state === "unreadable") return JSON.stringify({ ...base, why: r.why });
  return JSON.stringify(base);
}

try {
  const mod = await import(path.join(await frameworkRoot(), "ui", "lib", "commit-message.js"));
  if (typeof mod.readCommit !== "function") throw new Error("readCommit missing");
  process.stdout.write(`${line(mod.readCommit(await readStdin()))}\n`);
} catch {
  process.exitCode = 1;
}
