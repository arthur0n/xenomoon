import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCommitIdentity, checkPushIdentity } from "./git-identity.js";

const WANT = "dev@example.invalid";
const OTHER = "someone@example.invalid";
const github = {
  user: "acme-dev",
  commitEmail: WANT,
  issuesRepo: "acme-co/acme-issues",
  noAgentPush: true,
};

/** @param {string} command @param {{ env?: Record<string, string>, configured?: string, gh?: typeof github | null }} [o] */
function check(command, o = {}) {
  return checkCommitIdentity({
    command,
    env: o.env ?? {},
    configuredEmail: o.configured ?? WANT,
    factsAt: () => ({ email: { user: o.configured ?? WANT, author: "", committer: "" }, remotes: {}, defaultRemote: null }), // prettier-ignore
    github: o.gh === undefined ? github : o.gh,
  });
}
/** @param {ReturnType<typeof check>} r @param {RegExp} [why] */
function denied(r, why) {
  assert.equal(r.decision, "deny", r.reason);
  if (why) assert.match(r.reason, why);
}

test("no github block: every command is allowed, even a commit with another author", () => {
  const r = check(`git commit --author="X <${OTHER}>" -m x`, { gh: null, configured: OTHER });
  assert.equal(r.decision, "allow");
});

test("a command with no git commit is allowed", () => {
  assert.equal(check("git status && ls", { configured: OTHER }).decision, "allow");
});

test("the configured email matching in another letter case is allowed", () => {
  assert.equal(check("git commit -m x", { configured: "DEV@Example.invalid" }).decision, "allow");
});

test("a configured email that differs is denied and the reason says how to set it", () => {
  const r = check("git commit -m x", { configured: OTHER });
  denied(r, new RegExp(`${OTHER}.*${WANT}.*git config user.email ${WANT}`));
});

test("--author with another email is denied; --author with the project email beats GIT_AUTHOR_EMAIL", () => {
  denied(check(`git commit --author="X <${OTHER}>" -m x`), /author email .*--author/);
  const r = check(`git commit --author="X <${WANT}>" -m x`, { env: { GIT_AUTHOR_EMAIL: OTHER } });
  assert.equal(r.decision, "allow");
});

test("GIT_AUTHOR_EMAIL inline or in env, and GIT_COMMITTER_EMAIL in env, are denied", () => {
  denied(check(`GIT_AUTHOR_EMAIL=${OTHER} git commit -m x`), /GIT_AUTHOR_EMAIL variable/);
  denied(check("git commit -m x", { env: { GIT_AUTHOR_EMAIL: OTHER } }), /author email/);
  denied(check("git commit -m x", { env: { GIT_COMMITTER_EMAIL: OTHER } }), /committer email/);
});

test("-c user.email overrides the configured email both ways", () => {
  denied(check(`git -c user.email=${OTHER} commit -m x`), /-c user.email/);
  assert.equal(
    check(`git -c user.email=${WANT} commit -m x`, { configured: OTHER }).decision,
    "allow",
  );
});

test("GIT_AUTHOR_EMAIL beats -c author.email, as git applies them", () => {
  const r = check(`git -c author.email=${WANT} commit -m x`, { env: { GIT_AUTHOR_EMAIL: OTHER } });
  denied(r, /GIT_AUTHOR_EMAIL/);
});

test("a commit hidden in sh -c or bash -c is read", () => {
  denied(check(`sh -c 'git commit --author="X <${OTHER}>" -m x'`), /--author/);
  denied(check(`GIT_AUTHOR_EMAIL=${OTHER} bash -c "git commit -m x"`), /GIT_AUTHOR_EMAIL/);
});

test("a commit in a subshell or $( ) is read", () => {
  denied(check(`( git -c user.email=${OTHER} commit -m x )`), /-c user.email/);
  denied(check(`echo $(git -c user.email=${OTHER} commit -m x)`), /-c user.email/);
});

test("a commit after cd, or after export / git config in the same command, is read", () => {
  denied(check(`cd child && git -c user.email=${OTHER} commit -m x`), /-c user.email/);
  denied(check(`export GIT_AUTHOR_EMAIL=${OTHER}; git commit -m x`), /GIT_AUTHOR_EMAIL/);
  denied(
    check(`git config user.email ${OTHER} && git commit -m x`),
    /cannot be checked: .*identity config/,
  );
});

test("an identity the check cannot read is denied as unreadable", () => {
  denied(check('git commit --author="$WHO" -m x'), /cannot be checked: the --author value/);
  denied(check("xargs git commit -m x"), /cannot be checked: a git commit is written in a form/);
});

test("--amend keeps the existing author, so only the committer is checked", () => {
  assert.equal(check(`GIT_AUTHOR_EMAIL=${OTHER} git commit --amend -m x`).decision, "allow");
  denied(check(`GIT_AUTHOR_EMAIL=${OTHER} git commit --amend --reset-author -m x`), /author email/);
});

test("the deny reason does not print the environment", () => {
  const r = check("git commit -m x", {
    env: { GIT_AUTHOR_EMAIL: OTHER, SECRET_TOKEN: "synthetic-project-token" },
  });
  denied(r);
  assert.doesNotMatch(r.reason, /synthetic-project-token|SECRET_TOKEN/);
});

/** One command per row, built around an email: the same shape with OTHER is refused, with WANT allowed.
 * @type {Array<[string, (e: string) => string]>} */
const HIDDEN = [
  ["sh -c", (e) => `sh -c 'git -c user.email=${e} commit -m x'`],
  ["bash -c", (e) => `bash -c "git -c user.email=${e} commit -m x"`],
  ["eval", (e) => `eval git -c user.email=${e} commit -m x`],
  ["subshell", (e) => `( git -c user.email=${e} commit -m x )`],
  ["$( )", (e) => `echo $(git -c user.email=${e} commit -m x)`],
  ["cd child &&", (e) => `cd child && git -c user.email=${e} commit -m x`],
  ["git -C dir", (e) => `git -C dir -c user.email=${e} commit -m x`],
  ["after ;", (e) => `ls; git -c user.email=${e} commit -m x`],
  ["after ||", (e) => `false || git -c user.email=${e} commit -m x`],
  ["after a newline", (e) => `ls\ngit -c user.email=${e} commit -m x`],
];

/** @typedef {{ c: string, env?: Record<string, string>, configured?: string }} Case */
/** Each row: the layer under test (w) and the layer below it (l); w decides the result.
 * @type {Array<[string, "author" | "committer", (w: string, l: string) => Case]>} */
const PRECEDENCE = [
  [
    "--author over GIT_AUTHOR_EMAIL",
    "author",
    (w, l) => ({ c: `git commit --author="X <${w}>" -m x`, env: { GIT_AUTHOR_EMAIL: l } }),
  ],
  [
    "GIT_AUTHOR_EMAIL over -c author.email",
    "author",
    (w, l) => ({ c: `git -c author.email=${l} commit -m x`, env: { GIT_AUTHOR_EMAIL: w } }),
  ],
  [
    "-c author.email over -c user.email",
    "author",
    (w, l) => ({
      c: `git -c user.email=${l} -c author.email=${w} commit -m x`,
      env: { GIT_COMMITTER_EMAIL: WANT },
    }),
  ],
  [
    "-c user.email over the configured email, author",
    "author",
    (w, l) => ({ c: `git -c user.email=${w} commit -m x`, configured: l }),
  ],
  [
    "GIT_COMMITTER_EMAIL over -c committer.email",
    "committer",
    (w, l) => ({ c: `git -c committer.email=${l} commit -m x`, env: { GIT_COMMITTER_EMAIL: w } }),
  ],
  [
    "-c committer.email over -c user.email",
    "committer",
    (w, l) => ({
      c: `git -c user.email=${l} -c committer.email=${w} commit -m x`,
      env: { GIT_AUTHOR_EMAIL: WANT },
    }),
  ],
  [
    "-c user.email over the configured email, committer",
    "committer",
    (w, l) => ({
      c: `git -c user.email=${w} commit -m x`,
      env: { GIT_AUTHOR_EMAIL: WANT },
      configured: l,
    }),
  ],
];

test("precedence: each layer beats the one below, refused with the wrong email and allowed with the right one", () => {
  for (const [name, role, build] of PRECEDENCE) {
    const bad = build(OTHER, WANT);
    denied(check(bad.c, bad), new RegExp(`${role} email ${OTHER}`));
    const good = build(WANT, OTHER);
    const ok = check(good.c, good);
    assert.equal(ok.decision, "allow", `${name}: ${ok.reason}`);
  }
});

test("author right and committer wrong is refused as the committer, and the reverse as the author", () => {
  const A = { GIT_AUTHOR_EMAIL: WANT, GIT_COMMITTER_EMAIL: OTHER };
  const B = { GIT_AUTHOR_EMAIL: OTHER, GIT_COMMITTER_EMAIL: WANT };
  denied(check("git commit -m x", { env: A }), /committer email/);
  denied(check("git commit -m x", { env: B }), /author email/);
  const both = { GIT_AUTHOR_EMAIL: WANT, GIT_COMMITTER_EMAIL: WANT };
  const ok = check("git commit -m x", { env: both, configured: OTHER });
  assert.equal(ok.decision, "allow", ok.reason);
});

test("hidden commits: every form is refused with the wrong email and allowed with the right one", () => {
  for (const [name, build] of HIDDEN) {
    denied(check(build(OTHER)), /-c user.email/);
    const ok = check(build(WANT), { configured: OTHER });
    assert.equal(ok.decision, "allow", `${name}: ${ok.reason}`);
  }
});

test("with no github block the wrong-email hidden commits are allowed", () => {
  for (const [name, build] of HIDDEN) {
    const r = check(build(OTHER), { gh: null });
    assert.equal(r.decision, "allow", `${name}: ${r.reason}`);
  }
});

test("things that are not a commit are allowed with a block set, even with a wrong email around", () => {
  const cmds = ["git log --author=x", "git config user.email x", 'echo "git commit"', "git status"];
  for (const c of cmds) {
    const r = check(c, { configured: OTHER, env: { GIT_AUTHOR_EMAIL: OTHER } });
    assert.equal(r.decision, "allow", `${c}: ${r.reason}`);
  }
});

// ── push ─────────────────────────────────────────────────────────────────────
const GOOD = "https://github.com/acme-co/acme-api.git";
const SSH = "git@github.com:acme-co/acme-api.git";
/** @param {string} command @param {{ url?: string, pushUrl?: string | null, off?: boolean, owner?: boolean, def?: string | null }} [o] */
function push(command, o = {}) {
  return checkPushIdentity({
    command,
    github: o.off ? null : { ...github, noAgentPush: o.owner ?? false },
    factsAt: () => ({
      email: { user: WANT, author: "", committer: "" },
      remotes: { origin: { url: o.url ?? GOOD, pushUrl: o.pushUrl ?? null } },
      defaultRemote: o.def === undefined ? "origin" : o.def,
    }),
  });
}
/** @param {ReturnType<typeof push>} r @param {string} label */
const allowed = (r, label) => {
  assert.equal(r.decision, "allow", `${label}: ${r.reason}`);
};

test("push: no github block allows a push to SSH; with a block, a command with no push is allowed", () => {
  allowed(push("git push origin main", { off: true, url: SSH }), "off");
  denied(push("git push origin main", { url: SSH }), /remote origin/);
  allowed(push("git status && ls", { owner: true }), "no push");
});

/** Every form a push hides in; built around the destination. @type {Array<[string, (u: string) => string]>} */
const PUSH_FORMS = [
  ["plain", (u) => `git push ${u} main`],
  ["cd child &&", (u) => `cd child && git push ${u} main`],
  ["git -C dir", (u) => `git -C dir push ${u} main`],
  ["sh -c", (u) => `sh -c 'git push ${u} main'`],
  ["bash -c", (u) => `bash -c "git push ${u} main"`],
  ["eval", (u) => `eval git push ${u} main`],
  ["subshell", (u) => `( git push ${u} main )`],
  ["$( )", (u) => `echo $(git push ${u} main)`],
  ["after ;", (u) => `ls; git push ${u} main`],
  ["after ||", (u) => `false || git push ${u} main`],
  ["after a newline", (u) => `ls\ngit push ${u} main`],
];

test("push: noAgentPush denies every form; the same command is allowed when it is off", () => {
  for (const [name, build] of PUSH_FORMS) {
    denied(push(build(GOOD), { owner: true }), /owner's/);
    allowed(push(build(GOOD)), name);
    denied(push(build(SSH)), /not an HTTPS GitHub address/);
  }
});

/** Remote addresses refused, each with an accepted twin. @type {Array<[string, string, string]>} */
const URLS = [
  ["scp-like SSH", SSH, GOOD],
  ["ssh://", "ssh://git@github.com/acme-co/acme-api.git", GOOD],
  ["http://", "http://github.com/acme-co/acme-api.git", GOOD],
  ["a user", "https://dev@github.com/acme-co/acme-api.git", GOOD],
  [
    "a user and a password",
    "https://dev:pw@github.com/acme-co/acme-api",
    "https://github.com/acme-co/acme-api",
  ],
  ["another host", "https://gitlab.com/acme-co/acme-api.git", GOOD],
  ["a port", "https://github.com:443/acme-co/acme-api.git", GOOD],
  ["a local path", "/srv/git/acme-api.git", GOOD],
];

test("push: the remote's address must be HTTPS GitHub with no credentials; the reason names the remote", () => {
  for (const [name, bad, good] of URLS) {
    denied(
      push("git push origin main", { url: bad }),
      /remote origin .*HTTPS address of the repository/,
    );
    allowed(push("git push origin main", { url: good }), name);
  }
});

test("push: pushUrl is the destination when set, url otherwise", () => {
  denied(push("git push origin", { url: GOOD, pushUrl: SSH }), /remote origin/);
  allowed(push("git push origin", { url: SSH, pushUrl: GOOD }), "pushUrl wins");
});

test("push: an address on the command line or in --repo is judged itself; the argument wins over --repo", () => {
  denied(push(`git push ${SSH} main`), /not an HTTPS GitHub address/);
  allowed(push(`git push ${GOOD} main`, { url: SSH }), "explicit https");
  denied(push(`git push --repo=${SSH}`), /not an HTTPS/);
  allowed(push(`git push --repo ${GOOD}`, { url: SSH }), "--repo https");
  allowed(push(`git push --repo=${SSH} ${GOOD} main`, { url: SSH }), "argument over --repo");
});

test("push: a remote that does not exist, or a bare push with no known default, is denied", () => {
  denied(push("git push upstream main"), /upstream, which is not a remote/);
  allowed(push("git push origin main"), "known remote");
  denied(push("git push", { def: null }), /no remote and the default remote is not known/);
  allowed(push("git push"), "default remote");
});

test("push: a credential in the address is masked in the reason", () => {
  const r = push("git push origin", {
    url: "https://dev:synthetic-project-token@github.com/a/b.git",
  });
  denied(r, /\*\*\*@github\.com/);
  assert.doesNotMatch(r.reason, /synthetic-project-token/);
});

/** A push the check cannot read, and its readable twin. @type {Array<[string, string, string]>} */
const UNREAD = [
  ["behind sudo", "sudo git push origin", "git push origin"],
  ["expanded destination", 'git push "$R"', "git push origin"],
  ["inside a quoted $( )", 'echo "$(git push origin)"', "echo $(git push origin)"],
  [
    "-c remote.*",
    "git -c remote.origin.pushurl=x push origin",
    "git -c push.default=simple push origin",
  ],
  [
    "remotes edited first",
    "git remote set-url origin x && git push origin",
    "git remote -v && git push origin",
  ],
  ["a config variable", "GIT_DIR=x git push origin", "GIT_AUTHOR_NAME=x git push origin"],
  ["an unknown folder", 'cd "$D" && git push origin', "cd child && git push origin"],
  ["abbreviated --repo", `git push --rep=${GOOD}`, `git push --repo=${GOOD}`],
];

test("push: a push the check cannot read is denied; its readable twin is allowed", () => {
  for (const [name, bad, good] of UNREAD) {
    denied(push(bad), /cannot be checked/);
    allowed(push(good), name);
  }
});

test("push: mentions are not pushes, even with noAgentPush", () => {
  for (const c of [
    'echo "git push"',
    "git log --grep push",
    "git config push.default simple",
    "git stash push",
  ])
    allowed(push(c, { owner: true }), c);
  denied(push("git push", { owner: true }), /owner's/);
});

/** Addresses a push must refuse, each with the twin that differs only in the fault. @type {Array<[string, string, string]>} */
const BAD_ADDR = [
  ["scp-like SSH", "git@github.com:o/r.git", "https://github.com/o/r.git"],
  ["ssh://", "ssh://git@github.com/o/r.git", "https://github.com/o/r.git"],
  ["http://", "http://github.com/o/r", "https://github.com/o/r"],
  ["a user", "https://user@github.com/o/r", "https://github.com/o/r"],
  ["a user and password", "https://user:synthetic-pass@github.com/o/r", "https://github.com/o/r"],
  ["a port", "https://github.com:8443/o/r", "https://github.com/o/r"],
  ["another host", "https://gitlab.example.invalid/o/r", "https://github.com/o/r"],
  ["a look-alike host", "https://github.com.evil.example.invalid/o/r", "https://github.com/o/r"],
  ["no repo", "https://github.com/o", "https://github.com/o/r"],
  ["an absolute path", "/tmp/repo", "https://github.com/o/r"],
  ["a relative path", "../repo", "https://github.com/o/r"],
  ["file://", "file:///tmp/repo", "https://github.com/o/r"],
  ["a prefix", "https://gitlab.example.invalid/x/https://github.com/o/r", "https://github.com/o/r"],
  ["an extra path", "https://github.com/o/r/x", "https://github.com/o/r"],
];
/** The address as the remote's url, as its pushUrl over a good url, and as the command's own argument.
 * @type {Array<[string, (a: string, o?: { off?: boolean }) => ReturnType<typeof push>]>} */
const PLACES = [
  ["url", (a, o) => push("git push origin main", { ...o, url: a })],
  [
    "pushUrl over a good url",
    (a, o) => push("git push origin main", { ...o, url: GOOD, pushUrl: a }),
  ],
  ["the argument", (a, o) => push(`git push ${a} main`, o)],
];

test("push: each refused address is denied as url, pushUrl and argument; its twin is allowed there", () => {
  for (const [name, bad, good] of BAD_ADDR)
    for (const [place, run] of PLACES) {
      denied(run(bad), /not an HTTPS GitHub address/);
      allowed(run(good), `${name} twin as ${place}`);
    }
});

test("push: an HTTPS GitHub address with .git, a trailing slash or an uppercase host is allowed", () => {
  for (const a of [
    "https://github.com/o/r",
    "https://github.com/o/r.git",
    "https://github.com/o/r/",
    "https://GitHub.com/o/r",
  ])
    for (const [place, run] of PLACES) allowed(run(a), `${a} as ${place}`);
});

/** Push forms the owner switch must refuse; each is allowed with the switch off. @type {Array<[string, string]>} */
const PUSH_SHAPES = [
  ["bare", "git push"],
  ["remote and branch", "git push origin main"],
  ["force-with-lease", "git push --force-with-lease origin main"],
  ["tags", "git push origin --tags"],
  ["set upstream", "git push -u origin HEAD"],
  ["a delete", "git push origin :branch"],
  ["mirror", "git push --mirror"],
  ["all", "git push --all"],
  ["after &&", "ls && git push origin main"],
];

test("push: noAgentPush denies every push shape, saying it is the owner's; the same shape is allowed with it off", () => {
  for (const [name, c] of PUSH_SHAPES) {
    denied(push(c, { owner: true }), /owner/);
    allowed(push(c), name);
  }
});

test("push: a credential in the address is never printed, as url, pushUrl or argument; a mask is", () => {
  const cred = "https://user:synthetic-pass@github.com/o/r";
  for (const [place, run] of PLACES) {
    const r = run(cred);
    denied(r, /\*\*\*@github\.com/);
    assert.doesNotMatch(r.reason, /synthetic-pass/, place);
  }
});

test("push: with no github block every refused address and push shape is allowed", () => {
  for (const [name, bad] of BAD_ADDR)
    for (const [place, run] of PLACES) allowed(run(bad, { off: true }), `${name} as ${place}`);
  for (const [name, c] of PUSH_SHAPES) allowed(push(c, { off: true, owner: true }), name);
});

test("push: pull, fetch and remote -v are not pushes, even with noAgentPush and a bad remote", () => {
  for (const c of ["git pull", "git fetch origin", "git remote -v"])
    allowed(push(c, { owner: true, url: SSH }), c);
});
