// Pre-commit: lint + format only the staged files.
//
// eslint runs with --max-warnings 0 so any Tier A warning fails the commit; --fix
// auto-resolves what it can. That strictness is deliberate and KEPT for the whole tree —
// it also means a source file staged into a path eslint doesn't lint surfaces as a
// "file ignored" warning and blocks the commit, a guardrail against silently-unlinted code.
//
// The SINGLE carve-out is `.claude/workflows/`: those are Workflow DSL scripts eslint
// literally cannot parse (module-level `export` + top-level `return`, plus runtime-injected
// globals), so eslint.config.js ignores exactly that dir. Feeding one to eslint here would
// trip --max-warnings 0 on the "file ignored" warning, abort the hook, and let lint-staged
// stash the whole batch. So we drop ONLY `.claude/workflows/` from the eslint task (prettier
// still formats it); everything else — including the rest of `.claude/` — keeps the full
// strict gate + the unlinted-file guardrail. This matches eslint.config.js `ignores` exactly.
//
// HTML is intentionally left out so the pages' (ui/app/*.html) hand-tuned markup isn't reflowed.
const isWorkflowScript = (f) => /(^|\/)\.claude\/workflows\//.test(f);
// lint-staged splits a function task's string with string-argv, no shell
// (node_modules/lint-staged/lib/getSpawnedTask.js): each name is quoted so a name with a space
// stays one argument, with the quote it does not contain (string-argv has no escapes), and a
// name starting with "-" gets "./" so the tool never reads it as an option (#138).
const arg = (f) => {
  const name = f.startsWith("-") ? `./${f}` : f;
  return name.includes('"') ? `'${name}'` : `"${name}"`;
};
const args = (files) => files.map(arg).join(" ");

export default {
  "**/*.{js,jsx}": (staged) => {
    const cmds = [`prettier --write ${args(staged)}`];
    const lintable = staged.filter((f) => !isWorkflowScript(f));
    if (lintable.length) cmds.unshift(`eslint --max-warnings 0 --fix ${args(lintable)}`);
    return cmds;
  },
  "**/*.{json,md,css}": ["prettier --write"],
};
