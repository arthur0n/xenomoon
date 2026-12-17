// #201: the deployed check through the whole sweep (`runChecks(scope, { run })`): a ci project
// with an issue at Ready, not published; its `deploy-check` child process fails → degraded.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer } from "../../core/gh-identity-test-support.js";

after(asProjectServer("octo-cat"));
const dir = mkdtempSync(path.join(tmpdir(), "pulse-deployed-sweep-"));
mkdirSync(path.join(dir, ".xenomoon"));
process.env.GAME_DIR = dir;
process.env.XENOMOON_DOMAIN ??= "webapp";
const { runChecks } = await import("./pulse-checks.js");
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

const REPO = "acme-co/acme-issues";
const NOW = "2026-12-15T10:00:00.000Z";
const RUN = "https://github.com/o/r/actions/runs/5";
writeFileSync(
  path.join(dir, ".xenomoon", "settings.json"),
  JSON.stringify({
    github: { user: "octo-cat", commitEmail: "dev@example.invalid", issuesRepo: REPO },
    waysOfWorking: { way: "pr-into-main", main: "main", goLive: "ci" },
  }),
);
const flow = { issue: "7", at: "ready-not-published", triage: 0, fix: 0 };
writeFileSync(
  path.join(dir, ".xenomoon", "tasks.json"),
  JSON.stringify([
    { id: "t1", title: "#7", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }, // prettier-ignore
    { id: "t2", title: "How far?", owner: "owner", status: "done", kind: "question", created: NOW, preset: "how-far", repo: REPO, issue: 7, answer: "merged" }, // prettier-ignore
  ]),
);

/** A runner: git has an origin, gh answers empty lists, `deploy-check` answers `check`.
 * @param {() => { stdout: string }} check */
function fake(check) {
  /** @type {string[][]} */ const node = [];
  /** @param {string} bin @param {string[]} args */
  const run = async (bin, args) => {
    if (bin === "gh") return { stdout: args[0] === "auth" ? "" : "[]" };
    if (bin === "git") {
      if (args[0] === "remote") return { stdout: "git@github.com:acme-co/acme-api.git\n" };
      return { stdout: "" };
    }
    node.push(args.slice(1));
    return check();
  };
  return { run, node };
}

test("through runChecks: the issue at Ready, not published is asked once, and a deploy-check that crashes degrades the sweep", async () => {
  const crash = fake(() => {
    throw Object.assign(new Error("boom"), { code: 1, stdout: "", stderr: "node: bad" });
  });
  const r = await runChecks("project", { run: crash.run });
  assert.deepEqual(crash.node, [["deploy-check", "7"]]);
  assert.equal(r.degraded, true);
  assert.match(r.error ?? "", /deploy-check 7/);
  assert.equal(
    r.items.some((i) => i.id === "issue:7:deployed"),
    false,
  );
  const good = fake(() => ({ stdout: `deploy-check ✓ #7: deployed by deploy.yml (aaaaaaa) — ${RUN}\n` })); // prettier-ignore
  const g = await runChecks("project", { run: good.run });
  assert.equal(g.degraded, false);
  assert.equal(g.items.find((i) => i.id === "issue:7:deployed")?.fp, `deployed ${RUN}`);
});

test("through runChecks: deploy-check runs with its own 30 s limit, every other command with the 10 s one", async () => {
  /** @type {Map<string, number>} */ const limits = new Map();
  /** @param {string} bin @param {string[]} args @param {{ timeout?: number }} opts */
  const run = async (bin, args, opts) => {
    limits.set(bin === "gh" || bin === "git" ? bin : String(args[1]), Number(opts.timeout));
    if (bin === "gh") return { stdout: args[0] === "auth" ? "" : "[]" };
    if (bin === "git") return { stdout: args[0] === "remote" ? "git@github.com:acme-co/acme-api.git\n" : "" }; // prettier-ignore
    return { stdout: `deploy-check ✓ #7: deployed by deploy.yml (aaaaaaa) — ${RUN}\n` };
  };
  await runChecks("project", { run });
  assert.deepEqual(Object.fromEntries(limits), { git: 10_000, gh: 10_000, "deploy-check": 30_000 });
});
