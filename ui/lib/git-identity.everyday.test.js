// The identity hook's refusals of inline git config (#140) leave the lines an agent types every
// day alone. Each line has the decision the rule intends: the rule refuses `-c credential.*`,
// `-c url.*.insteadOf`, token and GIT_CONFIG_* variables, a changed home or an identity override.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCommitIdentity, checkPushIdentity } from "./git-identity.js";
import { GIT_ENV } from "./git-identity.push.js";

const WANT = "dev@example.invalid";
const github = { commitEmail: WANT, noAgentPush: false };
const repo = {
  email: { user: WANT, author: "", committer: "" },
  remotes: { origin: { url: "https://github.com/acme-co/acme-api.git", pushUrl: null, pushUrlCount: 1 } }, // prettier-ignore
  defaultRemote: "origin",
};
const factsAt = (/** @type {string} */ dir) =>
  dir === "" || dir === "child" ? repo : { why: `not a git repository: ${dir}` };
const commit = (/** @type {string} */ command) => checkCommitIdentity({ command, env: {}, factsAt, github }); // prettier-ignore
const push = (/** @type {string} */ command) => checkPushIdentity({ command, factsAt, github });

const COMMITS = [
  'git commit -m "x (issue 5)"',
  "git -C child commit -m x",
  "git commit --amend --no-edit",
  "git -c core.editor=true commit",
  "git -c commit.gpgsign=false commit",
  "HUSKY=0 git commit -m x",
  "EDITOR=true git commit",
  'git commit -am "fix"',
];
const PUSHES = [
  "git push origin HEAD",
  "git push -u origin branch",
  "git -c http.version=HTTP/1.1 push",
  "git -c push.default=current push",
  "git -c core.editor=true push",
  "export FOO=1 && git push",
  "git -C child push origin HEAD",
  "git commit -m x && git push origin HEAD",
];

test("everyday commit lines are allowed", () => {
  for (const c of COMMITS) assert.equal(commit(c).decision, "allow", `${c}: ${commit(c).reason}`);
});

test("everyday push lines are allowed (a block with noAgentPush off)", () => {
  for (const c of PUSHES) assert.equal(push(c).decision, "allow", `${c}: ${push(c).reason}`);
});

test("the lines the rule is for are still refused, with a reason that names what to run", () => {
  /** @type {Array<[string, "commit" | "push", RegExp]>} */
  const rows = [
    [
      "git -c credential.helper= commit -m x",
      "commit",
      /-c credential\.helper changes the credentials/,
    ],
    ["git -c credential.helper= push", "push", /-c credential\.helper changes the credentials/],
    ["git -c url.a.insteadOf=b push", "push", /-c url\.a\.insteadOf=b changes where git pushes/],
    [
      "git -c url.a.pushInsteadOf=b commit -m x",
      "commit",
      /-c url\.a\.pushinsteadof rewrites the addresses/,
    ],
    [
      "GIT_CONFIG_COUNT=1 git commit -m x",
      "commit",
      /GIT_CONFIG_COUNT changes where git reads its config/,
    ],
    [
      "GIT_CONFIG_GLOBAL=/x git push",
      "push",
      /GIT_CONFIG_GLOBAL changes where git reads its config/,
    ],
    ["GH_TOKEN=synthetic-project-token git push", "push", /GH_TOKEN sets a credential/],
    ["HOME=/tmp git commit -m x", "commit", /HOME changes where git reads its config/],
    ["git -c user.email=other@example.invalid commit -m x", "commit", /would record the author email other@example\.invalid/], // prettier-ignore
    ["GIT_SSH_COMMAND=ssh git push", "push", /GIT_SSH_COMMAND changes how git or gh connects/],
  ];
  for (const [line, kind, why] of rows) {
    const r = kind === "commit" ? commit(line) : push(line);
    assert.equal(r.decision, "deny", line);
    assert.match(r.reason, why, line);
    // Every refusal says what to run instead: the identity one names the email, the rest the plain form.
    const fix = kind === "commit" ? /dev@example\.invalid|plain `git commit`/ : /Push with `git push <remote>`/; // prettier-ignore
    assert.match(r.reason, fix, line);
  }
});

/** Commit and push forms of a line: the variable inline, exported first, and through env. @param {string} v */
const VAR_FORMS = (v) => [
  `${v}=x git commit -m x`,
  `export ${v}=x && git commit -m x`,
  `${v}=x git push origin`,
  `export ${v}=x && git push origin`,
  `env ${v}=x git push origin`,
];
/** @param {string} line */
const run = (line) => (/ commit /.test(line) ? commit(line) : push(line));

test("everyday GIT_ variables are allowed for commit and push, and every name on the harmless list is", () => {
  const lines = ["GIT_EDITOR=true git commit", "export GIT_EDITOR=true && git commit", "GIT_MERGE_AUTOEDIT=no git commit", "GIT_TERMINAL_PROMPT=0 git push", "GIT_TRACE=1 git push"]; // prettier-ignore
  for (const l of lines) assert.equal(run(l).decision, "allow", `${l}: ${run(l).reason}`);
  for (const v of GIT_ENV.harmless)
    for (const l of VAR_FORMS(v)) assert.equal(run(l).decision, "allow", `${l}: ${run(l).reason}`);
});

test("each refused variable is denied for commit and push with its group's reason naming it; the twin with GIT_EDITOR is allowed", () => {
  /** @type {Record<string, string[]>} */
  const byPrefix = { GIT_CONFIG: ["GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM"], GIT_SSL_: ["GIT_SSL_NO_VERIFY", "GIT_SSL_CERT", "GIT_SSL_KEY", "GIT_SSL_CAINFO"] }; // prettier-ignore
  /** @type {Array<[string, string]>} */
  const rows = GIT_ENV.groups.flatMap((g) => [...g.names, ...g.prefixes.flatMap((p) => byPrefix[p] ?? [])].map((v) => /** @type {[string, string]} */ ([v, g.why]))); // prettier-ignore
  rows.push(["GIT_TRACE_CURL", "is not on the list of variables known to be harmless here; run the command without it"]); // prettier-ignore
  for (const [v, why] of rows) {
    for (const l of VAR_FORMS(v)) {
      const r = run(l);
      assert.equal(r.decision, "deny", l);
      assert.ok(r.reason.includes(`${v} ${why}`), `${l}: ${r.reason}`);
      const twin = l.replace(`${v}=`, "GIT_EDITOR=");
      assert.equal(run(twin).decision, "allow", `${twin}: ${run(twin).reason}`);
    }
  }
});

// -c keys that change who a push authenticates as, where it goes, or what runs: [key=value, twin key=value]
/** @type {Array<[string, string]>} */
const KEYS = [
  ["http.extraHeader=Authorization: Bearer synthetic-project-token", "http.version=HTTP/1.1"],
  ["HTTP.ExtraHeader=Authorization: Bearer synthetic-project-token", "HTTP.postBuffer=524288000"],
  ["http.https://github.com/.extraHeader=Authorization: x", "http.https://github.com/.version=HTTP/2"], // prettier-ignore
  ["http.extraHeader.version=HTTP/2", "http.extraHeader.version=HTTP/2"],
  ["http.proxy=http://proxy.example.invalid", "http.postBuffer=1"],
  ["http.https://github.com/.proxy=http://proxy.example.invalid", "core.quotePath=false"],
  ["http.cookieFile=/x", "color.ui=never"],
  ["http.sslCert=/x", "advice.detachedHead=false"],
  ["http.sslKey=/x", "commit.gpgsign=false"],
  ["core.sshCommand=ssh -i /x", "core.editor=true"],
  ["core.askPass=/x", "core.editor=true"],
  ["core.gitProxy=/x", "core.editor=true"],
  ["core.hooksPath=/x", "core.editor=true"],
  ["remote.origin.url=https://x.example.invalid/a.git", "push.default=current"],
  ["remote.origin.pushurl=https://x.example.invalid/a.git", "push.default=current"],
  ["remote.origin.proxy=http://proxy.example.invalid", "push.default=current"],
];

test("-c keys that change the push's identity or target are denied for commit and push naming the key, case-insensitively; the twin is allowed", () => {
  for (const [kv, twin] of KEYS) {
    const key = kv.split("=")[0] ?? "";
    for (const sub of ["commit -m x", "push origin"]) {
      const bad = run(`git -c "${kv}" ${sub}`);
      const ok = run(`git -c "${twin}" ${sub}`);
      if (kv === twin) assert.equal(bad.decision, "allow", `${kv}: subsection, not variable`);
      else {
        assert.equal(bad.decision, "deny", `${kv} ${sub}`);
        assert.ok(bad.reason.toLowerCase().includes(`-c ${key.toLowerCase()}`), bad.reason);
      }
      assert.equal(ok.decision, "allow", `${twin} ${sub}: ${ok.reason}`);
    }
  }
});

test("identity keys and variables are judged by the email they set: the right one is allowed, the wrong one denied", () => {
  for (const c of [
    `git -c user.email=${WANT} commit -m x`,
    "git -c user.name=X commit -m x",
    `GIT_AUTHOR_EMAIL=${WANT} git commit -m x`,
    `EMAIL=${WANT} git push origin`,
    `git -c user.email=${WANT} push origin`,
  ])
    // prettier-ignore
    assert.equal(run(c).decision, "allow", `${c}: ${run(c).reason}`);
  assert.match(commit("git -c committer.email=x@example.invalid commit -m x").reason, /committer email x@example\.invalid/); // prettier-ignore
  assert.match(commit("GIT_AUTHOR_EMAIL=x@example.invalid git commit -m x").reason, /GIT_AUTHOR_EMAIL/); // prettier-ignore
});

test("with no github block every refused variable and -c key is allowed, as today", () => {
  const lines = [...KEYS.map(([kv]) => `git -c "${kv}" push origin`), ...GIT_ENV.groups.flatMap((g) => g.names.flatMap(VAR_FORMS))]; // prettier-ignore
  for (const command of lines) {
    const r = / commit /.test(command)
      ? checkCommitIdentity({ command, env: {}, factsAt, github: null })
      : checkPushIdentity({ command, factsAt, github: null });
    assert.equal(r.decision, "allow", command);
  }
});
