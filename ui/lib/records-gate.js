/** The records gate of #333: the record command an approved Design names on its DB line
 * (design-records.js) is refused, for every agent, until the owner's Yes on the record card
 * (`recordsYes` on the issue's flow, tasks-store.wait.records.js). The same command with more
 * arguments (a trial flag) passes; after the Yes only that exact command in that folder runs; after
 * a No it stays refused. A command is read with the shell reader, `cd <dir> && …` included. Node
 * builtins and ui/lib only: the hook consequential-gate.mjs loads it by path. A board or a command
 * that cannot be read refuses nothing (the hook's fail-open rule). */
import path from "node:path";
import { readProjectBoardChecked } from "./board-read.js";
import { isOpenFlow } from "./flow-key.js";
import { commandWords, parseDesignRecords } from "./design-records.js";
import { lexCommands, stripRunWords } from "./shell-read.js";
import { folderAt, joinDir } from "./shell-read.cmd.js";
import { issueLabel } from "./issue-ref.js";

/** @typedef {import("./types.js").Task} Task */
/** @typedef {{ command: string, cwd: string }} RecordsAnswer */
/** An open flow whose approved Design names a record change, with the owner's answers.
 * @typedef {{ issue: string, commands: { words: string[], count: number }[], yes?: RecordsAnswer, no?: RecordsAnswer }} RecordFlow */

const wordsOf = commandWords;

/** Every open flow of `list` with an approved Design whose DB line names a record change.
 * @param {Task[]} list @returns {RecordFlow[]} */
export function recordFlows(list) {
  return list.flatMap((t) => {
    const flow = isOpenFlow(t) ? t.flow : undefined;
    if (!flow?.design?.approvedAt) return [];
    const { records } = parseDesignRecords(flow.design.lines?.db);
    const commands = records.map((r) => ({ words: wordsOf(r.command), count: r.count })).filter((c) => c.words.length); // prettier-ignore
    if (!commands.length) return [];
    return [{ issue: flow.issue, commands, ...(flow.recordsYes ? { yes: flow.recordsYes } : {}), ...(flow.recordsNo ? { no: flow.recordsNo } : {}) }]; // prettier-ignore
  });
}

/** @param {string[]} a @param {string[]} b */
const same = (a, b) => a.length === b.length && a.every((w, i) => w === b[i]);

/** Is `ans` this exact command in this folder? @param {RecordsAnswer | undefined} ans
 * @param {string[]} words @param {string | null} dir */
const answers = (ans, words, dir) =>
  !!ans && dir !== null && same(wordsOf(ans.command), words) && path.normalize(ans.cwd) === dir;

/** The refusal of a record command before the owner's Yes. @param {RecordFlow} f
 * @param {number} count @param {string} cmd @param {string} dir */
function beforeYes(f, count, cmd, dir) {
  const issue = /^\d+$/.test(f.issue) ? f.issue : JSON.stringify(f.issue);
  return (
    `This command changes records: the approved Design of ${issueLabel(f.issue)} names it on its DB line (records: ${count}). ` +
    "It runs only after the owner's Yes on the record card. Run its trial first, then open the card with the tasks tool: " +
    `{ op: "flow", issue: ${issue}, to: "waiting-owner", records: { count: <records the trial found>, trial: "<its output>", command: ${JSON.stringify(cmd)}, cwd: ${JSON.stringify(dir)}, undo: "<how it is undone>" } }. ` +
    "His Yes lets exactly this command in this folder run while the issue stays at its step."
  );
}

/** The refusal after the owner's No. */
export const RECORDS_SAID_NO =
  "The owner said No to this record change on the record card, so it is refused. It is not asked again.";

/**
 * The refusal of a command that runs a record change an approved Design names, or null.
 * @param {string} cmd the Bash command
 * @param {{ cwd: string, projectDir: string, readBoard?: (dir: string) => Task[] | null }} where
 *   `cwd` the folder a bare command runs in; `projectDir` the folder whose board is read
 * @returns {string | null}
 */
export function recordsDeny(cmd, { cwd, projectDir, readBoard = boardOf }) {
  const flows = projectDir ? recordFlows(readBoard(projectDir) ?? []) : [];
  if (!flows.length) return null;
  let cmds;
  try {
    cmds = lexCommands(cmd);
  } catch {
    return null;
  }
  for (const [k, c] of cmds.entries()) {
    const words = stripRunWords(c.argv);
    const f = folderAt(cmds, k);
    const dir = f.dir === null ? null : path.normalize(joinDir(cwd, f.dir));
    for (const flow of flows) {
      const named = flow.commands.find((d) => same(d.words, words));
      if (!named) continue;
      if (answers(flow.no, words, dir)) return RECORDS_SAID_NO;
      if (!answers(flow.yes, words, dir)) return beforeYes(flow, named.count, words.join(" "), dir ?? cwd); // prettier-ignore
    }
  }
  return null;
}

/** The board of `projectDir`, or null when it cannot be read. @param {string} projectDir */
function boardOf(projectDir) {
  try {
    const got = readProjectBoardChecked(projectDir);
    return got.ok ? got.tasks : null;
  } catch {
    return null;
  }
}
