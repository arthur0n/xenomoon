// #179: the package gate's decision on injected readers (no git; temp files only for the default package.json reader).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NO_DESIGN, packageDecision, packageGate, readPackageJson } from "./package-gate.js";

const EXT = "package: add dev left-pad@1.3.0 package: remove dev old-dep@1.0.0";
const PKG = { devDependencies: { "old-dep": "1.0.0" } };
/** @param {string} issue */
const build = (issue) => ({ task: /** @type {any} */ ({}), issue, external: EXT });
/** @type {Record<string, string>} */
const BRANCHES = { "/p": "main", "/p/wt": "fix/179-x", "/p/sub": "fix/179-x", "/p/other": "fix/180-y", "/p/feat": "feature-x" }; // prettier-ignore

/** Fake readers: `/p…` is the project's checkout; #179 is at Build with an approved Design;
 * `main` is push-to-main only when `push` is set, with `flows` issues at Build; `pkg` the package.json.
 * @param {{ push?: boolean, flows?: number, seen?: string[], pkg?: object | null }} [o]
 * @returns {Partial<import("./package-gate.js").PackageReaders>} */
const readersOf = ({ push = false, flows = 1, seen = [], pkg = PKG } = {}) => ({
  branch: (d) => (seen.push(d), BRANCHES[d] ?? null),
  packageJson: () => pkg,
  inCheckout: () => (d) => d.startsWith("/p"),
  approvedFlow: (_p, issue) => (issue === "179" ? build("179") : null),
  approvedFlows: () => Array.from({ length: flows }, (_, i) => build(String(179 + i))),
  pushToMain: () => (push ? "main" : null),
});
/** The gate on fake readers (readersOf). @param {string} cmd
 * @param {{ dir?: string, push?: boolean, flows?: number, seen?: string[], pkg?: object | null }} [o] */
function gate(cmd, { dir = "/p/wt", ...o } = {}) {
  return packageGate(cmd, { installDir: dir, projectDir: "/p", readers: readersOf(o) });
}

const ADD = "npm i -D -E left-pad@1.3.0";
/** A refusal's why ("" when allowed). @param {import("./package-gate.js").PackageVerdict} v */
const whyOf = (v) => (v.allow ? "" : v.why);

test("a named add on the issue's branch runs", () => {
  assert.deepEqual(gate(ADD), { allow: true });
  assert.deepEqual(gate("rtk yarn remove old-dep"), { allow: true });
});

test("every dependency segment must be allowed; one that is not refuses the whole command", () => {
  const v = gate(`${ADD} && npm i -D -E right-pad@1.0.0`);
  assert.deepEqual(v, { allow: false, why: "right-pad is not named on the Design's External line.", external: EXT }); // prettier-ignore
});

test("a matcher refusal carries the Design's External line; a board refusal says none", () => {
  assert.deepEqual(gate("npm i -D left-pad@1.3.0"), { allow: false, why: "The exact flag (-E) is missing, so package.json would get a range.", external: EXT }); // prettier-ignore
  assert.deepEqual(gate(ADD, { dir: "/p/other" }), { allow: false, why: "Issue #180 is not at Build with an approved Design.", external: NO_DESIGN }); // prettier-ignore
});

test("the folder: the cd target, relative to the install folder, else the install folder", () => {
  /** @type {string[]} */ const seen = [];
  assert.deepEqual(gate(`cd /p/wt && ${ADD}`, { dir: "/p", seen }), { allow: true });
  assert.deepEqual(gate(`cd sub && ${ADD}`, { dir: "/p", seen }), { allow: true });
  assert.deepEqual(seen, ["/p/wt", "/p/sub"]);
});

test("a folder outside the checkout, an unknown folder or an unreadable one refuses", () => {
  assert.match(whyOf(gate(`cd /elsewhere && ${ADD}`)), /not a checkout of the project/); // prettier-ignore
  assert.match(whyOf(gate(ADD, { dir: "" })), /folder is not known/);
  assert.match(whyOf(gate(`cd /p/wt || ${ADD}`)), /folder cannot be read/);
});

test("an install inside another command or a substitution cannot be read", () => {
  assert.match(whyOf(gate(`sh -c '${ADD}'`)), /inside another command/);
  assert.match(whyOf(gate(`echo "$(npm i evil)" && ${ADD}`)), /inside a substitution/);
});

test("the branch: none, not named for an issue, or main without push-to-main refuses", () => {
  assert.match(whyOf(gate(ADD, { dir: "/p/none" })), /has no branch/);
  assert.match(whyOf(gate(ADD, { dir: "/p/feat" })), /feature-x is not named for an issue/); // prettier-ignore
  assert.match(whyOf(gate(ADD, { dir: "/p" })), /main is not named for an issue/);
});

test("a package.json that cannot be read refuses; one with no dependency lists is an empty inventory", () => {
  assert.deepEqual(gate(ADD, { pkg: null }), { allow: false, why: "The package.json of the install folder could not be read.", external: EXT }); // prettier-ignore
  assert.deepEqual(gate(ADD, { pkg: {} }), { allow: true });
});

test("the owner's No for this command and folder wins over a Design match and over a Yes", () => {
  const answer = { command: ADD, cwd: "/p/wt" };
  /** @param {object} answers */
  const decide = (answers) =>
    packageDecision(ADD, {
      installDir: "/p/wt",
      projectDir: "/p",
      isSubagent: true,
      readers: { ...readersOf(), stepFlow: () => ({ ...build("179"), at: "build", ...answers }) },
    }).verdict;
  assert.equal(decide({}), "allow");
  assert.equal(decide({ packageNo: answer }), "deny");
  assert.equal(decide({ packageYes: answer, packageNo: answer }), "deny");
});

test("on main, the owner's No on the one approved Build refuses also when a second flow is at Fix", () => {
  const no = { command: ADD, cwd: "/p" };
  const v = packageDecision(ADD, {
    installDir: "/p",
    projectDir: "/p",
    isSubagent: true,
    readers: {
      ...readersOf({ push: true }),
      stepFlows: () => [
        { ...build("179"), at: "build", packageNo: no },
        { ...build("180"), at: "fix", external: "" },
      ],
    },
  });
  assert.equal(v.verdict, "deny");
  assert.match("message" in v ? v.message : "", /owner said no/);
});

test("the owner's No on the flow of a second install folder of one command refuses", () => {
  const cmd = `cd /p/wt && ${ADD} && cd /p/other && ${ADD}`;
  const v = packageDecision(cmd, {
    installDir: "/p",
    projectDir: "/p",
    isSubagent: true,
    readers: {
      ...readersOf(),
      approvedFlow: (_p, issue) => build(issue),
      stepFlow: (_p, issue) => ({
        ...build(issue),
        at: "build",
        ...(issue === "180" ? { packageNo: { command: cmd, cwd: "/p" } } : {}),
      }),
    },
  });
  assert.equal(v.verdict, "deny");
  assert.match("message" in v ? v.message : "", /owner said no/);
});

test("the default package.json reader: absent, malformed, scalar or array is none; an object is read", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pkg-read-"));
  try {
    /** @param {string} text */
    const read = (text) => (writeFileSync(path.join(dir, "package.json"), text), readPackageJson(dir)); // prettier-ignore
    assert.equal(readPackageJson(dir), null);
    assert.equal(read("{ not json"), null);
    assert.equal(read("42"), null);
    assert.equal(read("[1, 2]"), null);
    assert.deepEqual(read("{}"), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a removal whose folder has no readable package.json is refused through the default reader", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pkg-gate-"));
  try {
    const { packageJson: _drop, ...rd } = readersOf();
    rd.inCheckout = () => () => true;
    rd.branch = () => "fix/179-x";
    const v = packageGate("rtk yarn remove old-dep", { installDir: dir, projectDir: "/p", readers: rd }); // prettier-ignore
    assert.deepEqual(v, { allow: false, why: "The package.json of the install folder could not be read.", external: EXT }); // prettier-ignore
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("main under push-to-main matches only exactly one issue at Build", () => {
  assert.deepEqual(gate(ADD, { dir: "/p", push: true }), { allow: true });
  assert.match(whyOf(gate(ADD, { dir: "/p", push: true, flows: 2 })), /2 issues are at Build/); // prettier-ignore
  assert.match(whyOf(gate(ADD, { dir: "/p", push: true, flows: 0 })), /No issue is at Build/); // prettier-ignore
});
