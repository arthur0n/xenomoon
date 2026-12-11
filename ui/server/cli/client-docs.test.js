// Client docs generator (#48): only `audience: client` records whose status is stable (absent
// counts as stable) reach the output; the output never lands inside the repo. Fake records only.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clientDocTerms,
  outProblem,
  scanClientDocs,
  selectClientDocs,
  writeClientDocs,
} from "./client-docs.js";

/** Every temp folder of this file; removed once when the file's tests end. @type {string[]} */
const scratch = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** A new temp folder under the OS temp dir, removed after the last test. @param {string} prefix */
function scratchDir(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

/** Run the CLI with an empty install registry and no local denylist file, so only --deny and
 * the given env terms count. @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
const run = (args, env = {}) => {
  const { XENOMOON_DENYLIST: _f, XENOMOON_DENYLIST_TERMS: _t, ...base } = process.env;
  return execFileSync("node", [CLI, ...args], {
    stdio: "pipe",
    env: {
      ...base,
      HOME: scratchDir("client-docs-home-"),
      XENOMOON_REGISTRY: path.join(tmpdir(), "client-docs-no-registry.json"),
      ...env,
    },
  });
};

const CLI = fileURLToPath(new URL("./client-docs.js", import.meta.url));

/** One record in the #73 shape. @param {string} slug @param {string} extra @param {string} [body] */
const record = (slug, extra, body = `Decision of ${slug}.\n\n## Why\n\nWhy of ${slug}.\n`) =>
  `---\ntype: verdicts\ntitle: ${slug}\ndescription: verdict ${slug}\n${extra}generated: { by: human:test, at: 2026-11-07T10:00:00Z }\n---\n${body}`;

/** A fake library: one record per case. @returns {string} the library root */
function fakeLibrary() {
  const root = scratchDir("client-docs-lib-");
  const dir = path.join(root, "verdicts");
  mkdirSync(dir);
  /** @param {string} slug @param {string} extra */
  const rec = (slug, extra) => {
    writeFileSync(path.join(dir, `${slug}.md`), record(slug, extra));
  };
  rec("shared-ok", "audience: client\n");
  rec("shared-stable", "audience: client\nstatus: stable\n");
  rec("shared-old", "audience: client\nstatus: deprecated\n");
  rec("shared-draft", "audience: client\nstatus: draft\n");
  rec("internal-one", "");
  writeFileSync(path.join(dir, "index.md"), "# verdicts — index\n");
  return root;
}

test("selectClientDocs keeps client + stable (absent or explicit); drops deprecated, draft, internal", () => {
  const files = selectClientDocs(fakeLibrary()).map((d) => d.file);
  assert.deepEqual(files, ["verdicts/shared-ok.md", "verdicts/shared-stable.md"]);
});

test("writeClientDocs writes bodies without frontmatter plus an index", () => {
  const out = path.join(scratchDir("client-docs-out-"), "site");
  writeClientDocs(fakeLibrary(), out);
  const page = readFileSync(path.join(out, "verdicts", "shared-ok.md"), "utf8");
  assert.equal(page, "Decision of shared-ok.\n\n## Why\n\nWhy of shared-ok.\n");
  const index = readFileSync(path.join(out, "index.md"), "utf8");
  assert.ok(index.includes("- [shared-ok](verdicts/shared-ok.md) — verdict shared-ok"));
  for (const gone of ["shared-old", "shared-draft", "internal-one"]) {
    assert.ok(!index.includes(gone), gone);
    assert.ok(!existsSync(path.join(out, "verdicts", `${gone}.md`)), gone);
  }
});

test("outProblem refuses the repo and a non-empty folder", () => {
  const repo = scratchDir("client-docs-repo-");
  assert.match(outProblem(repo, repo), /inside the framework repo/);
  assert.match(outProblem(path.join(repo, "out"), repo), /inside the framework repo/);
  const full = scratchDir("client-docs-full-");
  writeFileSync(path.join(full, "x.md"), "x");
  assert.match(outProblem(full, repo), /not empty/);
  assert.equal(outProblem(path.join(full, "..", "client-docs-new"), repo), "");
});

test("CLI: --out is required; a run inside the repo exits non-zero", () => {
  assert.throws(() => execFileSync("node", [CLI], { stdio: "pipe" }));
  const inside = path.join(path.dirname(CLI), "client-docs-out");
  assert.throws(() => execFileSync("node", [CLI, "--out", inside], { stdio: "pipe" }));
  assert.ok(!existsSync(inside));
});

test("scanClientDocs finds a planted term in the output; clean output passes (#49)", () => {
  const root = fakeLibrary();
  writeFileSync(
    path.join(root, "verdicts", "shared-ok.md"),
    record("shared-ok", "audience: client\n", "Built for Acme-Fake last spring.\n\n## Why\n\nW.\n"),
  );
  const out = path.join(scratchDir("client-docs-scan-"), "site");
  writeClientDocs(root, out);
  const hits = scanClientDocs(out, ["acme-fake"]);
  assert.deepEqual(
    hits.map((h) => [h.file, h.match]),
    [[path.join("verdicts", "shared-ok.md"), "acme-fake"]],
  );
  assert.deepEqual(scanClientDocs(out, ["other-fake"]), []);
});

test("CLI exits non-zero on a planted term, zero when clean (#49)", () => {
  const root = fakeLibrary();
  writeFileSync(
    path.join(root, "verdicts", "shared-stable.md"),
    record(
      "shared-stable",
      "audience: client\nstatus: stable\n",
      "acme-fake inside.\n\n## Why\n\nW.\n",
    ),
  );
  const base = scratchDir("client-docs-cli-");
  assert.throws(
    () => run(["--root", root, "--out", path.join(base, "a"), "--deny", "acme-fake"]),
    (/** @type {{ status?: number, stderr?: Buffer }} */ e) =>
      e.status === 1 && String(e.stderr).includes("acme-fake"),
  );
  assert.match(
    String(run(["--root", root, "--out", path.join(base, "b")])),
    /ok {2}client-docs: 2/,
  );
});

test("CLI reads the local denylist: an XENOMOON_DENYLIST_TERMS term fails the run (#56)", () => {
  const root = fakeLibrary();
  writeFileSync(
    path.join(root, "verdicts", "shared-ok.md"),
    record("shared-ok", "audience: client\n", "Made for acme-fake.\n\n## Why\n\nW.\n"),
  );
  const base = scratchDir("client-docs-deny-");
  assert.throws(
    () =>
      run(["--root", root, "--out", path.join(base, "a")], {
        XENOMOON_DENYLIST_TERMS: "acme-fake",
      }),
    (/** @type {{ status?: number, stderr?: Buffer }} */ e) =>
      e.status === 1 && String(e.stderr).includes("acme-fake"),
  );
  assert.match(
    String(run(["--root", root, "--out", path.join(base, "b")])),
    /ok {2}client-docs: 2/,
  );
});

/** A temp output folder holding one file with `text`. @param {string} text */
function outWith(text) {
  const out = scratchDir("client-docs-words-");
  writeFileSync(path.join(out, "doc.md"), text);
  return out;
}

/** Hits of one text for the given term sources. @param {string} text
 * @param {string[]} project @param {string[]} explicit */
const hitsOf = (text, project, explicit = []) => {
  const { terms, wordTerms } = clientDocTerms({ project, explicit });
  return scanClientDocs(outWith(text), terms, wordTerms);
};

test("a short project term matches as a whole word only (hyphen, underscore, digit boundaries)", () => {
  assert.equal(hitsOf("a fabcde b", ["abc"]).length, 0, "inside a longer word: no hit");
  assert.equal(hitsOf("see abc here", ["abc"]).length, 1, "own word: one hit");
  assert.equal(hitsOf("abc-def", ["abc"]).length, 1, "next to a hyphen: hit");
  assert.equal(hitsOf("abc_def", ["abc"]).length, 1, "next to an underscore: hit");
  assert.equal(hitsOf("abc2", ["abc"]).length, 0, "next to a digit: no hit");
  assert.deepEqual(hitsOf("see ABC here", ["abc"])[0], {
    file: "doc.md",
    signal: "codename",
    match: "abc",
  });
});

test("a short explicit term keeps substring matching", () => {
  const hits = hitsOf("a fabcde b", [], ["abc"]);
  assert.deepEqual(
    hits.map((h) => h.match),
    ["abc"],
  );
});

test("a project term of 4+ letters matches inside a word", () => {
  assert.equal(hitsOf("xalphax", ["alpha"]).length, 1);
});

test("a term in both sources gives exactly one hit per file", () => {
  assert.equal(hitsOf("see abc here", ["abc"], ["ABC "]).length, 1);
  // inside a word only: the explicit substring path still wins, exactly one hit
  assert.equal(hitsOf("a fabcde b", ["abc"], ["ABC "]).length, 1);
});

test("the whole-word pass skips a file it cannot read", (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0) {
    t.skip("chmod 000 does not block reading on Windows or for root");
    return;
  }
  const out = scratchDir("client-docs-unreadable-");
  writeFileSync(path.join(out, "ok.md"), "see abc here");
  const locked = path.join(out, "locked.md");
  writeFileSync(locked, "see abc here");
  chmodSync(locked, 0o000);
  try {
    assert.deepEqual(scanClientDocs(out, [], ["abc"]), [
      { file: "ok.md", signal: "codename", match: "abc" },
    ]);
  } finally {
    chmodSync(locked, 0o644);
    rmSync(out, { recursive: true, force: true });
  }
});

test("clientDocTerms splits project terms at 3 characters; explicit terms always stay substrings", () => {
  assert.deepEqual(clientDocTerms({ project: ["ab", "abc", "alph"], explicit: [] }), {
    terms: ["alph"],
    wordTerms: ["ab", "abc"],
  });
  assert.deepEqual(clientDocTerms({ project: [], explicit: ["ab", "abc", "alph"] }), {
    terms: ["ab", "abc", "alph"],
    wordTerms: [],
  });
});
