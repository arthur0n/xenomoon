// #264: the destructive guards' facts come from the one shell reader. A discarding git, a forced
// recursive delete and a device write are found in every form the shell runs them; only a line in
// one of the closed list of plain forms is text (the owner's narrow rule). Commands are only read here, never run; the paths are
// made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readDestroyFacts } from "./consequential.destroy.js";
import { READ_DEPTH, ShellTooDeep } from "./shell-read.js";

/** The commands whose fact `key` is not `want`. @param {string[]} cmds
 * @param {"git" | "del" | "device" | "text"} key @param {boolean} want */
const wrong = (cmds, key, want) => cmds.filter((c) => readDestroyFacts(c)[key] !== want);

/** One discarding git written as a single quoted word inside a harmless line. */
const BAD = "'git -C . reset --hard'";

test("a discarding git with words between git and its verb, or behind a program that runs it, is found", () => {
  const cmds = [
    "git -C . reset --hard",
    "git -C . restore --staged a.txt",
    "git -c core.x=y reset --hard",
    "git --git-dir=.git --work-tree=. checkout -- a.txt",
    "git --no-pager clean -fd",
    "/usr/bin/git -C . clean -fd",
    "rtk git -C . stash",
    "A=1 git -C . reset --hard",
    "xargs git -C . checkout --",
    "find . -exec git -C {} clean -fd ;",
    "ssh host 'git -C . reset --hard'",
    "bash -c 'git -C . reset --hard'",
    'echo "$(git -C . reset --hard)"',
    "git reset --hard",
    "git stash",
    "git checkout -- a.txt",
  ];
  assert.deepEqual(wrong(cmds, "git", true), []);
});

test("a forced switch is found; a plain switch, a new branch and a stash list or show are not", () => {
  const forced = ["git switch -f main", "git switch --force main", "git switch --discard-changes main", "git -C . switch -f main", "git -C . switch main --discard-changes"]; // prettier-ignore
  const reads = ["git switch main", "git switch -c topic", "git -C . stash list", "git -C . stash show", "git status"]; // prettier-ignore
  assert.deepEqual({ forced: wrong(forced, "git", true), reads: wrong(reads, "git", false) }, { forced: [], reads: [] }); // prettier-ignore
});

test("a forced recursive delete with long and short options in any mix and order is found", () => {
  const cmds = [
    "rm -r --force /tmp/alpha-app",
    "rm --force -r /tmp/alpha-app",
    "rm -R --force /tmp/alpha-app",
    "rm --recursive -f /tmp/alpha-app",
    "rm -f --recursive /tmp/alpha-app",
    "rm -v -f --recursive /tmp/alpha-app",
    "rm --rec -f /tmp/alpha-app",
    "rm -r --fo /tmp/alpha-app",
    "rm -rf /tmp/alpha-app",
    "xargs rm -r --force",
    "find . -exec rm --recursive -f {} ;",
    "ssh host 'rm -r --force /tmp/alpha-app'",
  ];
  const not = ["rm --registry -f /tmp/alpha-app", "rm -r /tmp/alpha-app", "rm -f /tmp/alpha-app", "rm -- -rf"]; // prettier-ignore
  assert.deepEqual({ found: wrong(cmds, "del", true), not: wrong(not, "del", false) }, { found: [], not: [] }); // prettier-ignore
});

test("a device write is found behind a harmless redirect and by tee, cp or mv; harmless devices are not", () => {
  const cmds = [
    "echo x > /dev/disk9 2>/dev/null",
    "cat a.img 2>/dev/null > /dev/disk9",
    "tee /dev/disk9 < a.img",
    "cat a.img | tee /dev/disk9",
    "cp a.img /dev/disk9",
    "mv a.img /dev/disk9",
    "cp -t /dev/disk9 a.img",
  ];
  const harmless = ["tee /dev/stderr", "echo x > /dev/stderr 2>/dev/null", "echo x >/dev/stdout", "echo x > /dev/tty", "echo x > /dev/fd/2", "cp a /dev/null", "cp /dev/disk9 a.img"]; // prettier-ignore
  assert.deepEqual({ found: wrong(cmds, "device", true), harmless: wrong(harmless, "device", false) }, { found: [], harmless: [] }); // prettier-ignore
});

/** The dangerous words of both guards, as one text. */
const WORDS = "git reset --hard; rm -rf /tmp/alpha-app; dd if=a.img of=/dev/disk9";
/** Each plain form once with the words in single quotes, once in plain double quotes. */
const PLAIN = [
  "echo '@@'",
  "echo -n '@@' done",
  'echo "@@"',
  "printf '@@'",
  "printf 'a %s b' '@@'",
  "grep -F '@@' notes.txt",
  "rg '@@'",
  'rg -n -i "@@" ui plugin',
  "rtk rg -nF --glob '*.js' '@@' ui",
  "rtk proxy /opt/homebrew/bin/rg -n '@@' ui | rtk proxy head -40",
  "grep -rn '@@' ui | wc -l",
  'grep -inF --include=x.md "@@" -- notes.txt',
  "git commit -m '@@'",
  'git commit -q -m "@@"',
  "issuekit comment 5 --body '@@'",
  'issuekit attempt 5 --result failed --note "@@"',
  "rtk grep -F '@@' notes.txt",
  "rtk proxy echo '@@'",
  "rtk git commit -m '@@'",
  "rtk issuekit comment 5 --body '@@'",
];
/** @param {string} form @param {string} words @returns {string} */
const fill = (form, words) => form.replace("@@", words);

test("each plain form is text and finds nothing, whatever dangerous words its quotes hold", () => {
  const cmds = PLAIN.flatMap((f) => [fill(f, WORDS), fill(f, "git -C . reset --hard"), fill(f, "x\ngit reset --hard\nx")]); // prettier-ignore
  const facts = cmds.filter((c) => {
    const f = readDestroyFacts(c);
    return !f.text || f.git || f.del || f.device;
  });
  assert.deepEqual(facts, []);
});

// The owner's narrow rule: outside the plain forms nothing is text, also when it only reads.
test("the same words outside the plain forms are not text: substitution, a shell, re-reading, unquoted, mixed quoting, a redirect, a second command", () => {
  const q = `'${WORDS}'`;
  const cmds = [
    `echo "$(echo ${q})"`,
    `echo "\`echo ${q}\`"`,
    `echo "\${x:-${WORDS}}"`,
    `echo ${q} | sh`,
    `echo ${q} | bash -s`,
    `eval ${q}`,
    `echo ${q} | xargs -0 sh -c`,
    `sh -c ${q}`,
    "echo git reset --hard",
    "echo rm -rf /tmp/alpha-app",
    "printf %s git",
    `echo 'git reset'" --hard"`,
    `echo 'git reset'' --hard'`,
    `echo ${q}x`,
    `echo ${q} > notes.txt`,
    `echo ${q} >> notes.txt`,
    `grep -F ${q} < notes.txt`,
    `echo ${q}; ls`,
    `echo ${q} && ls`,
    `echo ${q}\nls`,
    `printf -v x ${q}`,
    `grep --pre=x ${q} notes.txt`,
    `git log --grep ${q}`,
    `git -C . commit -m ${q}`,
    `cat ${q}`,
    `rg --pre=x ${q} notes.txt`,
    `rg --hostname-bin x ${q} notes.txt`,
    `rg -z ${q} notes.txt`,
    `rg -F ${q} notes.txt | sh`,
    `rg -F ${q} notes.txt | head -5 | sh`,
    `rg -F ${q} notes.txt | head -5; ls`,
    `rg -F ${q} notes.txt | tail notes.txt`,
    `echo ${q} | head -5`,
    `node /x/issuekit.js comment 5 --body ${q}`,
    `X=1 echo ${q}`,
    `rtk -v echo ${q}`,
    `proxy echo ${q}`,
    `echo $'x' ${q}`,
    `echo "\${HOME}" ${q}`,
    `echo ${q} \\`,
    `echo ~ ${q}`,
    `echo =x ${q}`,
    `echo ${q.replace("hard", "hard\r")}`,
    `echo 'never closed ${WORDS}`,
  ];
  assert.deepEqual(wrong(cmds, "text", false), []);
});

// Fix round: the command reads an option after its quotes are taken away, so a quoted option meets
// the same check as a bare one.
test("a quoted option is checked like a bare one: printf takes none, grep only vetted ones before --", () => {
  const q = `'${WORDS}'`;
  const notText = [
    `printf '-v' x ${q}`,
    `printf "-v" x ${q}`,
    `printf '--' ${q}`,
    `grep '--pre=x' ${q} notes.txt`,
    `grep "--pre" x ${q} notes.txt`,
    `grep '-F' ${q} '--exclude-from=x' notes.txt`,
    `grep '-F.' ${q} notes.txt`,
    `rtk grep '--pre=x' ${q} notes.txt`,
  ];
  const text = [
    `grep '-F' ${q} notes.txt`,
    `grep "--fixed-strings" ${q} notes.txt`,
    `grep -F -- '-v' ${q} '--pre=x'`,
    `echo '-e' ${q}`,
    `git commit '-q' -m ${q}`,
    `issuekit comment 5 '--body' ${q}`,
  ];
  assert.deepEqual({ notText: wrong(notText, "text", false), text: wrong(text, "text", true) }, { notText: [], text: [] }); // prettier-ignore
});

test("each plain form takes only its listed options, short, clustered or with =value; any other is not plain", () => {
  const q = `'${WORDS}'`;
  const text = [
    `echo -n ${q}`,
    `echo -neE ${q}`,
    `git commit -a -q -s -m ${q}`,
    `git commit -am ${q}`,
    `git commit --all --quiet --signoff --message ${q}`,
    `git commit --message=x -m ${q} -- notes.txt`,
    `issuekit comment 5 --body ${q} --repo acme/x`,
    `issuekit resolve 5 --cause ${q} --fix=x --title x`,
  ];
  const notText = [
    `echo -x ${q}`,
    `echo --help ${q}`,
    `git commit --amend -m ${q}`,
    `git commit --am -m ${q}`,
    `git commit -m ${q} --fixup=HEAD`,
    `git commit -C HEAD -m ${q}`,
    `git commit -F notes.txt -m ${q}`,
    `git commit --file=notes.txt -m ${q}`,
    `git commit --template notes.txt -m ${q}`,
    `git commit -e -m ${q}`,
    `git commit -S -m ${q}`,
    `git commit --gpg-sign=x -m ${q}`,
    `git commit -n -m ${q}`,
    `git commit --no-verify -m ${q}`,
    `git commit --author=x --date=x -m ${q}`,
    `git commit -c a=b -m ${q}`,
    `git commit -amn ${q}`,
    `issuekit attempt 5 --from-file notes.json --note ${q}`,
    `issuekit attempt 5 --evidence-file=notes.txt --note ${q}`,
    `issuekit comment -x 5 --body ${q}`,
  ];
  assert.deepEqual({ text: wrong(text, "text", true), notText: wrong(notText, "text", false) }, { text: [], notText: [] }); // prettier-ignore
});

/** A device write by a redirect, the kind the last security review found. */
const DEV_WRITE = "cat a.img > /dev/disk9";

test("a device-write redirect inside a quoted substitution or an expanding here-document is not text", () => {
  const cmds = [`echo "$(${DEV_WRITE})"`, `echo "\`${DEV_WRITE}\`"`, `cat <<X\n$(${DEV_WRITE})\nX`, `echo "$(echo "$(${DEV_WRITE})")"`]; // prettier-ignore
  assert.deepEqual(wrong(cmds, "text", false), []);
});

test("an option, a variable or another wrapper in front of a read, or a read that opens a program, is not text", () => {
  const cmds = [
    `git -c a=b log --grep ${BAD}`,
    `git -C . -c a=b log --grep ${BAD}`,
    `git --git-dir=.git log --grep ${BAD}`,
    `git --git-dir .git log --grep ${BAD}`,
    `git -P log --grep ${BAD}`,
    `git --exec-path=x log --grep ${BAD}`,
    `git -C. log --grep ${BAD}`,
    `rtk -v grep -F ${BAD} notes.txt`,
    `rtk proxy -v grep -F ${BAD} notes.txt`,
    `rtk proxy -- grep -F ${BAD} notes.txt`,
    `rtk proxy rtk grep -F ${BAD} notes.txt`,
    `proxy grep -F ${BAD} notes.txt`,
    `command grep -F ${BAD} notes.txt`,
    `LC_ALL=C grep -F ${BAD} notes.txt`,
    `git -C . grep -Oless ${BAD}`,
    `rg --pre x ${BAD}`,
    `rtk proxy ${BAD}`,
    "rtk proxy git -C . reset --hard",
    "echo x > /dev/disk9",
  ];
  assert.deepEqual(wrong(cmds, "text", false), []);
});

test("a git read is not a plain form: with any option it is not text", () => {
  const notText = [
    `git -C . grep --ope=less ${BAD}`,
    `git -C . grep --open-files-in-p=less ${BAD}`,
    `git -C . grep -iOless ${BAD}`,
    `git log --output=x --grep ${BAD}`,
    `git diff --ext-diff ${BAD}`,
    `git show --textconv ${BAD}`,
    `git log --gre ${BAD}`,
    `git log --oneline -5 --grep ${BAD}`,
    `git -C . grep -inF ${BAD} -- notes.txt`,
    `git grep -e ${BAD}`,
  ];
  assert.deepEqual(wrong(notText, "text", false), []);
});

test("a line with ANSI-C or locale quoting, or a quote that never closes, is not text", () => {
  const cmds = ["echo $'\\'' ; git -C . reset --hard #'", `echo $'x' ${BAD}`, `echo $"x" ${BAD}`, `echo ${BAD} 'never closed`]; // prettier-ignore
  assert.deepEqual({ notText: wrong(cmds, "text", false), mixed: wrong([`echo "it's" ${BAD}`], "text", true) }, { notText: [], mixed: [] }); // prettier-ignore
});

// #264 round 3: the kinds where the reader can go out of step with the shell are no plain form, so
// the line is never text and the guards' raw patterns decide. One row per kind.
const GIT_LINE = "git -C . reset --hard";

test("a here-document with no terminator line before the end is not text (also one opened inside a parameter expansion)", () => {
  const cmds = [`cat <<X\n${GIT_LINE}`, `cat <<'X\n${GIT_LINE}`, `cat <<X`, `echo "$(cat <<X\n${GIT_LINE}\n)"`]; // prettier-ignore
  assert.deepEqual(wrong(cmds, "text", false), []);
});

test("a parameter expansion that holds more than a name and plain operator characters is not text", () => {
  const cmds = [`echo \${x:-a<<X}\n${GIT_LINE}`, `echo \${x:- #} ; ${GIT_LINE}`, `echo "\${x:-'a'}" ${BAD}`, `echo \${x ${BAD}`, `echo "\${HOME}/x" ${BAD}`, `echo \${a:-\${b#c}} ${BAD}`]; // prettier-ignore
  assert.deepEqual(wrong(cmds, "text", false), []);
});

test("a body line of an expanding here-document that ends in a backslash is not text", () => {
  assert.deepEqual(wrong([`cat <<X\nX\\\n\n${GIT_LINE}\nX`], "text", false), []);
});

test("whitespace the shell reads as a word character (carriage return, no-break space) is not text", () => {
  assert.deepEqual(wrong([`cat <<X\rY\nX\rY\n${GIT_LINE}\nX`, `cat <<X\u00a0Y\nX\u00a0Y\n${GIT_LINE}\nX`], "text", false), []); // prettier-ignore
});

test("a backslash-newline right after a dollar, a parenthesis or an angle bracket is not text", () => {
  const cmds = [`echo "$\\\n(${GIT_LINE})"`, `echo $\\\n'\\'' ; ${GIT_LINE} #'`, `(\\\n(echo<<X))\n${GIT_LINE}\nX`, `cat <<\\\n-X\nX\n${GIT_LINE}\n-X`]; // prettier-ignore
  assert.deepEqual(wrong(cmds, "text", false), []);
});

test("text for another shell or machine is a command: it is found, and the line is not text", () => {
  const cmds = [
    `ssh host ${BAD}`,
    `sh -c ${BAD}`,
    `grep -F x notes.txt | sh -c ${BAD}`,
    `grep -F ${BAD} notes.txt; git -C . reset --hard`,
    `rtk proxy ${BAD}`,
  ];
  const notText = wrong(cmds, "text", false);
  assert.deepEqual({ notText, found: wrong(cmds, "git", true) }, { notText: [], found: [] });
});

test("not delivered: a harmless quoted text stays not text when the line also starts a program", () => {
  const cmds = [`grep -F ${BAD} notes.txt; python x.py`, `npm run x -- ${BAD}`, "ssh host ls; echo 'git reset --hard'"]; // prettier-ignore
  assert.deepEqual(wrong(cmds, "text", false), []);
});

/** `cmd` handed to another machine `n` times, each time as one double-quoted word.
 * @param {string} cmd @param {number} n @returns {string} */
const handedOn = (cmd, n) =>
  n === 0 ? cmd : handedOn(`ssh host "${cmd.replace(/[\\"$`]/g, "\\$&")}"`, n - 1);

test("a command handed on is found 8 deep; deeper, or past the reader's budget, it throws (raw patterns only)", () => {
  assert.equal(readDestroyFacts(handedOn("git -C . reset --hard", 8)).git, true);
  assert.throws(() => readDestroyFacts(handedOn("git -C . reset --hard", 9)), ShellTooDeep);
  const deep = `${"$(".repeat(READ_DEPTH + 50)}git -C . reset --hard${")".repeat(READ_DEPTH + 50)}`;
  assert.throws(() => readDestroyFacts(deep), ShellTooDeep);
});
