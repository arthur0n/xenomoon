import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCommitIdentity, checkPushIdentity, gitFolders } from "./git-identity.js";

const WANT = "dev@example.invalid";
const OTHER = "someone@example.invalid";
const GOOD = "https://github.com/acme-co/acme-api.git";
const SSH = "git@github.com:acme-co/acme-api.git";
const github = { commitEmail: WANT, noAgentPush: false };

/** Facts of one folder. @param {{ user?: string, author?: string, committer?: string, url?: string, count?: number }} [o] */
const facts = (o = {}) => ({
  email: { user: o.user ?? WANT, author: o.author ?? "", committer: o.committer ?? "" },
  remotes: { origin: { url: o.url ?? GOOD, pushUrl: null, pushUrlCount: o.count ?? 1 } },
  defaultRemote: "origin",
});
/** A lookup from a map of folders; a folder not in it has no facts. @param {Record<string, ReturnType<typeof facts>>} map */
const at = (map) => (/** @type {string} */ dir) =>
  map[dir] ?? { why: `not a git repository: ${dir}` };
/** @param {string} command @param {ReturnType<typeof at>} factsAt */
const commit = (command, factsAt) => checkCommitIdentity({ command, env: {}, factsAt, github });
/** @param {string} command @param {ReturnType<typeof at>} factsAt */
const push = (command, factsAt) => checkPushIdentity({ command, factsAt, github });
/** @param {{ decision: string, reason: string }} r @param {RegExp} why */
function denied(r, why) {
  assert.equal(r.decision, "deny", r.reason);
  assert.match(r.reason, why);
}
/** @param {{ decision: string, reason: string }} r @param {string} label */
const allowed = (r, label) => {
  assert.equal(r.decision, "allow", `${label}: ${r.reason}`);
};

test("folder: a commit and a push after cd or git -C are judged with THAT folder's git config", () => {
  const map = at({ "": facts(), child: facts({ user: OTHER, url: SSH }), "a/b": facts() });
  for (const c of [
    "cd child && git commit -m x",
    "git -C child commit -m x",
    "(cd child; git commit -m x)",
  ])
    denied(commit(c, map), new RegExp(`author email ${OTHER}`));
  for (const c of [
    "cd child && git push origin",
    "git -C child push",
    "sh -c 'cd child && git push'",
  ])
    denied(push(c, map), /remote origin at .*not an HTTPS/);
  allowed(commit("(cd child); git commit -m x", map), "a cd in a closed subshell");
  allowed(commit("cd a && git -C b commit -m x", map), "cd then -C");
  allowed(push("git -C a -C b push origin", map), "-C relative to the one before");
  assert.deepEqual(gitFolders("(cd a && git -C b push); git commit -m x; ls").sort(), ["", "a/b"]);
});

test("folder: an unknown folder, or one with no git facts, is refused naming why; its readable twin is allowed", () => {
  const map = at({ "": facts(), child: facts() });
  /** @type {Array<[string, string, RegExp]>} */
  const rows = [
    ['cd "$D" && git push origin', "cd child && git push origin", /cd \$D uses a shell expansion/],
    ["false || cd child && git push", "cd child && git push", /joined by \|, \|\| or &/],
    ['eval "cd child" && git push', "eval 'echo hi' && git push", /an eval changes the folder/],
    ["git --git-dir=x push", "git push", /--git-dir points git at another repository/],
    ["cd nope && git push", "cd child && git push", /not a git repository: nope/],
  ];
  for (const [bad, good, why] of rows) {
    denied(push(bad, map), why);
    denied(commit(bad.replace(/git (--git-dir=x )?push( origin)?/, "git $1commit -m x"), map), why);
    allowed(push(good, map), good);
    allowed(commit(good.replace(/git push( origin)?/, "git commit -m x"), map), good);
  }
  const legacy = checkPushIdentity({ command: "cd child && git push", github, remotes: {}, defaultRemote: "origin" }); // prettier-ignore
  denied(legacy, /no git facts for the folder child/);
});

test("config author.email and committer.email beat user.email, also -c user.email; the fix names the key", () => {
  const r = commit(`git -c user.email=${WANT} commit -m x`, at({ "": facts({ author: OTHER }) }));
  denied(
    r,
    new RegExp(`author email ${OTHER} \\(from author.email .*git config author.email ${WANT}`),
  );
  denied(commit("git commit -m x", at({ "": facts({ committer: OTHER }) })), /committer email/);
  allowed(commit("git commit -m x", at({ "": facts({ user: OTHER, author: WANT, committer: WANT }) })), "role keys win"); // prettier-ignore
  allowed(commit(`git -c author.email=${WANT} commit -m x`, at({ "": facts({ author: OTHER }) })), "-c beats the file"); // prettier-ignore
});

test("push: a remote with more than one push address is refused; with one it is allowed", () => {
  denied(push("git push origin", at({ "": facts({ count: 2 }) })), /2 push addresses/);
  allowed(push("git push origin", at({ "": facts({ count: 1 }) })), "one address");
});

// #140: inline config that changes credentials or rewrites addresses, and credential variables.
// [label, the line before git (or ""), git's options, the twin's line, the twin's options, why]
/** @type {[string, string, string, string, string, RegExp][]} */
const ROUTES = [
  [
    "-c credential.*",
    "",
    "-c credential.helper=x",
    "",
    "-c push.default=simple",
    /-c credential\.helper/,
  ],
  ["-c credential.<url>.*", "", "-c credential.https://github.com.username=x", "", "-c core.pager=cat", /-c credential\.https:\/\/github\.com\.username/], // prettier-ignore
  ["-c url.*.insteadOf", "", "-c url.git@github.com:.insteadOf=https://github.com/", "", "-c push.default=simple", /-c url\.git@github\.com:\.insteadof/i], // prettier-ignore
  ["-c url.*.pushInsteadOf", "", "-c url.https://x.example/.pushInsteadOf=https://github.com/", "", "-c push.default=simple", /-c url\.https:\/\/x\.example\/\.pushinsteadof/i], // prettier-ignore
  ["--config-env credential", "", "--config-env=credential.helper=HELPER", "", "", /--config-env/],
  ["--config-env url", "", "--config-env=url.x.insteadOf=REWRITE", "", "", /--config-env/],
  ...[
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_KEY_0",
    "GIT_CONFIG_VALUE_0",
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM",
    "GIT_ASKPASS",
    "GH_TOKEN",
    "GITHUB_TOKEN",
  ].flatMap(
    // prettier-ignore
    (v) => /** @type {[string, string, string, string, string, RegExp][]} */ ([
      [`inline ${v}`, `${v}=x`, "", "GIT_AUTHOR_NAME=x", "", new RegExp(v)],
      [`export ${v}`, `export ${v}=x &&`, "", "export GIT_AUTHOR_NAME=x &&", "", new RegExp(v)],
      [`env ${v}`, `env ${v}=x`, "", "env GIT_AUTHOR_NAME=x", "", new RegExp(v)],
    ]),
  ),
];
const HERE = at({ "": facts() });
/** @param {string} lead @param {string} opts @param {string} sub */
const line = (lead, opts, sub) =>
  [lead, "git", opts, sub === "commit" ? "commit -m x" : "push origin"].filter(Boolean).join(" ");

test("routes around the identity: each form is denied for commit and push naming it; its twin is allowed", () => {
  for (const sub of ["commit", "push"]) {
    const run = sub === "commit" ? commit : push;
    for (const [label, lead, opts, twinLead, twinOpts, why] of ROUTES) {
      denied(run(line(lead, opts, sub), HERE), why);
      allowed(run(line(twinLead, twinOpts, sub), HERE), `${sub} twin of ${label}`);
    }
  }
});

test("routes around the identity: with no github block every form is allowed, as today", () => {
  for (const [label, lead, opts] of ROUTES) {
    const c = line(lead, opts, "commit");
    allowed(checkCommitIdentity({ command: c, env: {}, factsAt: HERE, github: null }), label);
    const p = line(lead, opts, "push");
    allowed(checkPushIdentity({ command: p, factsAt: HERE, github: null }), label);
  }
});

test("#138 a $( … ) or backtick in the middle of a push: the env prefix still counts, a folder from it is unknown", () => {
  const map = at({ "": facts() });
  const env =
    "env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=remote.origin.pushurl GIT_CONFIG_VALUE_0=ssh://example.invalid/repo";
  for (const c of [
    `${env} \`true\` git push origin main`,
    `${env} $(true) git push origin main`,
    `${env} git push origin main`,
  ])
    denied(push(c, map), /cannot be checked/);
  for (const c of [
    "git -C $(pwd) push origin",
    "git -C `pwd` push origin",
    'git -C "$(pwd)" push origin',
  ])
    denied(push(c, map), /a git option uses a shell expansion/);
  for (const c of ["git -C $(pwd) commit -m x", "git -C `pwd` commit -m x"])
    denied(commit(c, map), /git -C value cannot be read/);
  allowed(
    push("git push origin $(git branch --show-current)", map),
    "a destination read apart from the remote",
  );
  allowed(push("git push origin main", map), "the twin");
});
