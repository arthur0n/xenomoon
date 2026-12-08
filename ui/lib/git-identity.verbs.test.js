// The git identity guard reads every git command that can commit or push (#140, fix round 1): an
// unknown global option, an alias, the other commit-creating verbs, the other push verbs, gh's pull
// request and ref writes under noAgentPush, auth config set earlier in the line, a stale identity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCommitIdentity, checkPushIdentity, staleIdentityWhy } from "./git-identity.js";

const WANT = "dev@example.invalid";
const OTHER = "someone@example.invalid";
const GOOD = "https://github.com/acme-co/acme-api.git";
const SSH = "git@github.com:acme-co/acme-api.git";

/** One folder's facts. @param {{ user?: string, url?: string, aliases?: Record<string, string>, extraHeader?: string | null }} [o] */
const facts = (o = {}) => ({
  email: { user: o.user ?? WANT, author: "", committer: "" },
  remotes: { origin: { url: o.url ?? GOOD, pushUrl: null, pushUrlCount: 1 } },
  defaultRemote: "origin",
  aliases: o.aliases ?? {},
  extraHeader: o.extraHeader ?? null,
});
/** @param {string} command @param {Parameters<typeof facts>[0]} [o] */
const commit = (command, o) =>
  checkCommitIdentity({ command, env: {}, factsAt: () => facts(o), github: { commitEmail: WANT } });
/** @param {string} command @param {Parameters<typeof facts>[0]} [o] @param {boolean} [owner] */
const push = (command, o, owner = false) =>
  checkPushIdentity({ command, factsAt: () => facts(o), github: { noAgentPush: owner } });
/** @param {{ decision: string, reason: string }} r @param {RegExp} why @param {string} label */
function denied(r, why, label) {
  assert.equal(r.decision, "deny", `${label}: ${r.reason}`);
  assert.match(r.reason, why, label);
}
/** @param {{ decision: string, reason: string }} r @param {string} label */
function allowed(r, label) {
  assert.equal(r.decision, "allow", `${label}: ${r.reason}`);
}

test("F1: --attr-source takes the next word, so the push and the commit after it are judged", () => {
  denied(push("git --attr-source HEAD push origin HEAD", { url: SSH }), /not an HTTPS GitHub/, "push"); // prettier-ignore
  allowed(push("git --attr-source HEAD push origin HEAD"), "push to HTTPS");
  denied(commit("git --attr-source HEAD commit -m x", { user: OTHER }), /author email someone/, "commit"); // prettier-ignore
  allowed(commit("git --attr-source HEAD commit -m x"), "commit with the project's email");
});

test("F1: a global option git's docs do not list makes any git command unreadable", () => {
  for (const c of [
    "git --frob push origin main",
    "git --frob HEAD status",
    "git -Cx commit -m x",
  ]) {
    denied(push(c), /could not read which git command this is/, c);
    denied(commit(c), /could not read which git command this is/, c);
  }
  for (const c of [
    "git --no-pager -p --bare status",
    "git --exec-path=/x status",
    "git --list-cmds=main",
  ])
    // prettier-ignore
    allowed(push(c), c);
});

test("F2: an alias defined on the line (-c, --config-env, git config earlier) is denied", () => {
  for (const c of [
    "git -c alias.x=push x origin main",
    "git -c Alias.X=status status",
    "git --config-env=alias.x=V x",
    "git --config-env alias.x=V x",
    "git config alias.x push && git x origin main",
    "git config --global alias.x push; git status",
    `sh -c 'git config alias.x push' && git x`,
  ])
    denied(push(c), /alias/, c);
  for (const c of [
    "git -c core.pager=cat status",
    "git config core.pager cat && git status",
    "git config alias.x push",
  ])
    // prettier-ignore
    allowed(push(c), c);
});

test("F2: a configured alias is judged by what it expands to; a shell alias by its script", () => {
  const aliases = { x: "push", y: "x", ci: "commit", sh: "!git push origin main", ll: "!ls -la", q: "push 'o'", o: "-c a=b push" }; // prettier-ignore
  denied(push("git x origin main", { url: SSH, aliases }), /not an HTTPS GitHub/, "alias to push");
  allowed(push("git x origin main", { aliases }), "alias to push, HTTPS remote");
  denied(push("git X origin main", { aliases }, true), /owner's/, "alias name in capitals, noAgentPush"); // prettier-ignore
  denied(push("git y origin main", { url: SSH, aliases }), /not an HTTPS GitHub/, "alias to an alias"); // prettier-ignore
  denied(
    commit("git ci -m x", { user: OTHER, aliases }),
    /author email someone/,
    "alias to commit",
  );
  allowed(commit("git ci -m x", { aliases }), "alias to commit, right email");
  denied(push("git sh", { url: SSH, aliases }), /not an HTTPS GitHub/, "shell alias that pushes");
  allowed(push("git ll", { url: SSH, aliases }), "shell alias that does not push");
  denied(push("git q", { aliases }), /cannot read/, "alias with quotes");
  denied(push("git o", { aliases }), /cannot read/, "alias starting with an option");
  allowed(push("git lfs ls-files", { url: SSH, aliases }), "not an alias, not a push");
  allowed(push("git status", { url: SSH, aliases: { status: "push" } }), "an alias never hides a builtin"); // prettier-ignore
  const noFacts = checkPushIdentity({ command: "git x", factsAt: () => ({ why: "no repo" }), github: { noAgentPush: false } }); // prettier-ignore
  denied(noFacts, /may be an alias/, "aliases cannot be read");
});

test("F3a: every commit-creating verb records the project's email; a read-only subcommand is not judged", () => {
  for (const c of [
    "git merge feature",
    "git pull",
    "git revert HEAD",
    "git stash",
    "git stash push -m x",
    "git commit-tree HEAD^{tree}",
    "git notes add -m x",
    "git cherry-pick abc",
    "git am p.patch",
    "git rebase main",
    "git replay --onto main x..y",
  ]) {
    // prettier-ignore
    denied(commit(c, { user: OTHER }), /committer email someone|author email someone/, c);
    allowed(commit(c), c);
  }
  for (const c of [
    "git stash list",
    "git stash pop",
    "git notes show",
    "git notes --ref x list",
    "git log --author=x",
  ])
    // prettier-ignore
    allowed(commit(c, { user: OTHER }), c);
  for (const c of [
    "git fast-import",
    "git filter-branch",
    "git rebase -x 'make' main",
    "git rebase -i main",
    "git submodule foreach 'git push'",
    "git bisect run make",
    "git for-each-repo --config=x push",
  ])
    // prettier-ignore
    denied(commit(c), /cannot be checked/, c);
  allowed(commit("git rebase -Xtheirs main"), "a rebase strategy option is not -i");
});

test("F3b: send-pack, subtree push and lfs push are pushes, judged by their destination", () => {
  for (const c of [
    "git send-pack origin main",
    "git subtree push --prefix=p origin main",
    "git subtree push -P p origin main",
    "git lfs push origin main",
  ]) {
    // prettier-ignore
    denied(push(c, { url: SSH }), /not an HTTPS GitHub/, c);
    allowed(push(c), c);
    denied(push(c, {}, true), /owner's/, `${c} under noAgentPush`);
  }
  allowed(push("git subtree split -P p", { url: SSH }), "subtree split is local");
});

test("F3c: under noAgentPush gh pull-request and ref writes are denied; issue and label writes are not", () => {
  for (const c of [
    "gh pr create -f",
    "gh pr merge 7",
    "gh pr comment 7 -b x",
    "gh pr review 7 -a",
    "gh repo sync",
    "gh release create v1",
    "gh workflow run ci",
    "gh api repos/acme-co/acme-api/pulls -f title=x",
    "gh api repos/acme-co/acme-api/git/refs -X POST",
    "gh api graphql -f query=x",
    "gh api -X PATCH repos/acme-co/acme-api/issues/5 repos/acme-co/acme-api/pulls/5",
    "sudo gh pr merge 7",
    "echo $(gh pr merge 7)",
  ]) {
    // prettier-ignore
    denied(push(c, {}, true), /pull request or a ref/, c);
    allowed(push(c, {}, false), `${c} without noAgentPush`);
  }
  for (const c of [
    "gh issue comment 5 -b x",
    "gh issue edit 5 --add-label bug",
    "gh label create x",
    "gh api repos/acme-co/acme-issues/issues/5/comments -f body=x",
    "gh api repos/{owner}/{repo}/labels -f name=x",
    "gh pr view 7",
  ])
    // prettier-ignore
    allowed(push(c, {}, true), c);
});

test("F4: auth config set earlier in the line, in any scope, makes the push unreadable", () => {
  for (const c of [
    "git config http.https://github.com/.extraheader 'Authorization: basic x' && git push origin main",
    "git config --global credential.helper store && git push origin main",
    "git config core.sshCommand 'ssh -i k' && git push origin main",
    "git config --global url.https://x/.insteadOf https://github.com/ && git push origin main",
  ])
    denied(push(c), /credentials before it pushes/, c);
  allowed(push("git config core.pager cat && git push origin main"), "an unrelated key");
});

test("F4: an http.*.extraheader already in git's config denies a push, naming the key and where to look", () => {
  const key = "http.https://github.com/.extraheader";
  denied(push("git push origin main", { extraHeader: key }), /http\.https:\/\/github\.com\/\.extraheader.*--show-origin --get-regexp/, "header set"); // prettier-ignore
  allowed(push("git push origin main", { extraHeader: null }), "no header");
});

test("F5: a stale or missing session identity refuses a commit, push or gh call; matching is silent", () => {
  const block = { user: "acme-dev" };
  const stale = (/** @type {string} */ command, /** @type {{ user: string } | null} */ github, /** @type {string | undefined} */ marker) => staleIdentityWhy({ command, github, marker }); // prettier-ignore
  for (const c of ["git commit -m x", "git push origin main", "gh pr create", "git --frob x"]) {
    assert.match(stale(c, block, "acme-old") ?? "", /GitHub user changed.*restart the project server/, `${c}: changed`); // prettier-ignore
    assert.match(stale(c, block, undefined) ?? "", /restart the project server/, `${c}: no marker`);
    assert.match(
      stale(c, null, "acme-dev") ?? "",
      /restart the project server/,
      `${c}: block gone`,
    );
    assert.equal(stale(c, block, "acme-dev"), null, `${c}: matching`);
    assert.equal(stale(c, null, undefined), null, `${c}: no block, no marker`);
  }
  for (const c of ["ls -la", "git status", "git log"]) assert.equal(stale(c, block, "acme-old"), null, c); // prettier-ignore
});

test("H1: an alias's commit is judged with the outer line's variables and -c options", () => {
  const aliases = { ci: "!git commit", pc: "commit" };
  const o = { aliases };
  const env = `GIT_AUTHOR_EMAIL=${OTHER} GIT_COMMITTER_EMAIL=${OTHER}`;
  allowed(commit("git ci -m x", o), "shell alias, no override");
  denied(commit(`${env} git ci -m x`, o), /author email someone/, "shell alias, inline env");
  denied(commit(`env GIT_COMMITTER_EMAIL=${OTHER} git ci -m x`, o), /committer email someone/, "env prefix"); // prettier-ignore
  denied(commit(`export GIT_AUTHOR_EMAIL=${OTHER}; git ci -m x`, o), /author email someone/, "exported"); // prettier-ignore
  denied(commit(`git -c user.email=${WANT} ci -m x`, o), /alias runs a shell command.*-c/, "outer -c"); // prettier-ignore
  denied(commit("git --config-env=user.email=E ci -m x", o), /alias runs a shell command/, "outer --config-env"); // prettier-ignore
  allowed(commit("git pc -m x", o), "plain alias, no override");
  denied(commit(`${env} git pc -m x`, o), /author email someone/, "plain alias, inline env");
  denied(
    commit(`git -c user.email=${OTHER} pc -m x`, o),
    /author email someone/,
    "plain alias, -c",
  );
});

test("H2: git stash with no subcommand or a leading option is a push; notes reads past --ref", () => {
  for (const c of [
    "git stash -m list",
    'git stash -m "x"',
    "git stash --message=list",
    "git stash -u",
    "git stash -- list",
    "git notes --ref=x add -m list",
    "git notes --ref x add",
  ])
    denied(commit(c, { user: OTHER }), /committer email someone|author email someone/, c);
  for (const c of [
    "git stash list",
    "git stash show -p",
    "git notes",
    "git notes --ref x",
    "git notes --ref=x show",
  ])
    // prettier-ignore
    allowed(commit(c, { user: OTHER }), c);
});
