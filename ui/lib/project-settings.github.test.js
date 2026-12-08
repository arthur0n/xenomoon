// readGithubSettings (#140): the optional `github` block of <project>/.xenomoon/settings.json.
// Split from project-settings.test.js by concern (that file sits at the max-lines cap).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { projectSettingsFile } from "./project-paths.js";
import { readGithubSettings } from "./project-settings.js";

/** Run `fn` with a fresh temp dir (real path), removed afterwards. @param {(dir: string) => void} fn */
function withTmp(fn) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-projsettings-gh-")));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir @param {string} text */
function writeSettings(dir, text) {
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(projectSettingsFile(dir), text);
}

const GH = { user: "acme-dev", commitEmail: "dev@example.invalid" };

/** Assert the github block throws, naming the file and `key`. @param {string} dir @param {unknown} github @param {string} key */
function assertGithubThrows(dir, github, key) {
  writeSettings(dir, JSON.stringify({ github }));
  assert.throws(
    () => readGithubSettings(dir),
    (/** @type {Error} */ e) =>
      e.message.includes(projectSettingsFile(dir)) &&
      e.message.includes(`"${key}"`) &&
      e.message.includes("expected "),
    JSON.stringify(github),
  );
}

test("readGithubSettings normalises a valid block; issuesRepo null and noAgentPush false when absent", () => {
  withTmp((dir) => {
    writeSettings(dir, JSON.stringify({ github: GH }));
    assert.deepEqual(readGithubSettings(dir), { ...GH, issuesRepo: null, noAgentPush: false });
    const full = { ...GH, issuesRepo: "acme-co/acme-issues", noAgentPush: true };
    writeSettings(dir, JSON.stringify({ github: full }));
    assert.deepEqual(readGithubSettings(dir), full);
  });
});

test("readGithubSettings is null (off) for a missing file or no github key", () => {
  withTmp((dir) => {
    assert.equal(readGithubSettings(dir), null);
    writeSettings(dir, JSON.stringify({ browser: { deviceId: "id-1" } }));
    assert.equal(readGithubSettings(dir), null);
  });
});

test("readGithubSettings throws on a github block that is not an object", () => {
  withTmp((dir) => {
    for (const g of [null, [], "acme-dev", true]) assertGithubThrows(dir, g, "github");
  });
});

test("readGithubSettings throws when user or commitEmail is missing or malformed", () => {
  withTmp((dir) => {
    assertGithubThrows(dir, { commitEmail: GH.commitEmail }, "github.user");
    for (const user of ["-acme", "acme-", "acme--dev", "acme dev", "a".repeat(40), 5]) {
      assertGithubThrows(dir, { ...GH, user }, "github.user");
    }
    assertGithubThrows(dir, { user: GH.user }, "github.commitEmail");
    for (const commitEmail of [
      "dev.example.invalid",
      "dev@@example.invalid",
      "a@b@c",
      "dev @x.io",
      "dev@x.io ",
      "",
    ]) {
      assertGithubThrows(dir, { ...GH, commitEmail }, "github.commitEmail");
    }
  });
});

test("readGithubSettings throws on a bad issuesRepo or an unknown key", () => {
  withTmp((dir) => {
    for (const issuesRepo of ["acme-issues", "acme-co/a/b", "/acme-issues", "acme-co/..", null]) {
      assertGithubThrows(dir, { ...GH, issuesRepo }, "github.issuesRepo");
    }
    assertGithubThrows(dir, { ...GH, token: "synthetic-project-token" }, "github.token");
  });
});

test("readGithubSettings: noAgentPush is on only for true; a non-boolean throws", () => {
  withTmp((dir) => {
    writeSettings(dir, JSON.stringify({ github: { ...GH, noAgentPush: false } }));
    assert.equal(readGithubSettings(dir)?.noAgentPush, false);
    for (const noAgentPush of ["true", 1, null]) {
      assertGithubThrows(dir, { ...GH, noAgentPush }, "github.noAgentPush");
    }
  });
});

test("readGithubSettings throws, naming the file and the cause, when the file exists but cannot be read", () => {
  withTmp((dir) => {
    const file = projectSettingsFile(dir);
    /** @param {RegExp} cause */
    const throwsWith = (cause) => {
      assert.throws(
        () => readGithubSettings(dir),
        (/** @type {Error} */ e) => e.message.includes(file) && cause.test(e.message),
      );
    };
    writeSettings(dir, '{ "github": ');
    throwsWith(/not valid JSON/);
    writeSettings(dir, '["github"]');
    throwsWith(/not a JSON object/);
    if (process.getuid?.() !== 0) {
      writeSettings(dir, JSON.stringify({ github: {} }));
      chmodSync(file, 0o000);
      throwsWith(/cannot be read/);
    }
  });
});

test('readGithubSettings: an unparseable file without the word "github" is no block; with it, it throws', () => {
  withTmp((dir) => {
    for (const text of ['"acme"', "null", "5", "[]", '{ "theme": ']) {
      writeSettings(dir, text);
      assert.equal(readGithubSettings(dir), null, text);
    }
    /** @type {[string, RegExp][]} */
    const broken = [['"github"', /not a JSON object/], ['{ "theme": 1, "github" ', /not valid JSON/], ["{ github: 1 }", /not valid JSON/]]; // prettier-ignore
    for (const [text, cause] of broken) {
      writeSettings(dir, text);
      assert.throws(() => readGithubSettings(dir), cause, text);
    }
    writeSettings(dir, JSON.stringify({ theme: 1, github: { user: "acme-dev" } }));
    assert.throws(() => readGithubSettings(dir), /github\.commitEmail/, "a parseable broken block still throws"); // prettier-ignore
  });
});

test("readGithubSettings throws, never null, on a symlinked settings.json or .xenomoon", () => {
  withTmp((dir) => {
    const other = path.join(dir, "other");
    writeSettings(other, JSON.stringify({ github: GH }));
    const file = path.join(dir, "file");
    mkdirSync(path.join(file, ".xenomoon"), { recursive: true });
    symlinkSync(projectSettingsFile(other), projectSettingsFile(file));
    const marker = path.join(dir, "marker");
    mkdirSync(marker);
    symlinkSync(path.join(other, ".xenomoon"), path.join(marker, ".xenomoon"));
    for (const proj of [file, marker]) {
      assert.throws(
        () => readGithubSettings(proj),
        (/** @type {Error} */ e) =>
          e.message.includes(projectSettingsFile(proj)) && /not a regular file/.test(e.message),
        proj,
      );
    }
  });
});

test("H4: an unparseable file is lenient only with no github in any case, no \\u/\\x escape, valid UTF-8, no NUL", () => {
  withTmp((dir) => {
    const file = projectSettingsFile(dir);
    const stops = (/** @type {string} */ label) => {
      assert.throws(() => readGithubSettings(dir), (/** @type {Error} */ e) => e.message.includes(file), label); // prettier-ignore
    };
    writeSettings(dir, '{ "onboarded": true,');
    assert.equal(readGithubSettings(dir), null, "twin: plain truncated file is lenient");
    writeSettings(dir, '\uFEFF{ "onboarded": true,');
    assert.equal(readGithubSettings(dir), null, "a BOM alone keeps it lenient");
    writeSettings(dir, '{ "onboarded": true, "\\u0067ithub": { "user": "x" },');
    stops("escaped key");
    writeSettings(dir, '{ "onboarded": true, "\\x67ithub": 1,');
    stops("\\x escape");
    writeSettings(dir, '{ "onboarded": true, "note": "GitHub block below",');
    stops("GitHub in any case");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from('\uFEFF{ "onboarded": true,', "utf16le"));
    stops("UTF-16 file");
    writeFileSync(file, Buffer.from([0x7b, 0x20, 0xff, 0xfe, 0x2c]));
    stops("invalid UTF-8");
    writeSettings(dir, '{ "onboarded": true,\u0000');
    stops("NUL byte");
  });
});
