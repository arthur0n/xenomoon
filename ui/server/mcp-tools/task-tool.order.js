// The owner's order in the chat (#334): op "add" with `nextIssue.files` and `nextIssue.words`. The
// words must be the owner's own, typed in this chat (owner-requests.json `typed`), from a message
// that opened no files yet; each file must be a file of the repo's own folder an agent may change
// (ui/lib/own-folder-changes.js ownFolderRel). The files then open for this chat until its turn
// ends, for every agent of it, and each goes on the list of changes the next issue takes.
import path from "node:path";
import { textsHolding } from "../../lib/owner-asks.js";
import { filesNotNamed } from "../../lib/setup-files.js";
import {
  endSetup,
  giveBack,
  messageSpent,
  openForOrder,
  ownFolderRel,
  ownFolders,
  placeInOwnFolder,
  readOwnState,
} from "../../lib/own-folder-changes.js";
import { orderFiles } from "../features/tasks/next-issue.js";
import { takeOwnChanges } from "../cli/issuekit-worktree.own.js";

/** @typedef {import("../core/owner-requests.js").OwnerRequest} OwnerRequest */
/** @typedef {{ real: string, rel: string, repo?: string, parent?: true }} OrderFile */
/** @typedef {{ projectDir: string, session: string | null | undefined, typed: OwnerRequest[] }} OrderContext */

/** The folder a file of the order is read from: its repo's, or the project folder.
 * @param {string} projectDir @param {unknown} repo @returns {string | null} */
function baseOf(projectDir, repo) {
  if (repo === undefined) return projectDir;
  return ownFolders(projectDir).find((f) => f.repo === repo)?.root ?? null;
}

/** The checked order of op "add", null when the op carries none, or why it is refused.
 * @param {{ op: string, nextIssue?: import("../features/tasks/next-issue.js").NextIssueInput }} input
 * @param {OrderContext} ctx
 * @returns {null | { refused: string } | { files: OrderFile[], message: string }} */
export function orderCheck(input, ctx) {
  const ni = input.nextIssue;
  if (input.op !== "add" || ni?.files === undefined) return null;
  const files = orderFiles(ni.files);
  if (typeof files === "string" || !files)
    return { refused: files ?? "nextIssue.files is missing" };
  const base = baseOf(ctx.projectDir, ni.repo);
  if (!base) return { refused: `the project has no repo ${String(ni.repo)}` };
  /** @type {OrderFile[]} */ const out = [];
  for (const f of files) {
    const at = placeInOwnFolder(ctx.projectDir, path.resolve(base, f));
    if (!at || !ownFolderRel(at.rel))
      return { refused: `${f} is not a file of the repo's own folder an order may change (CLAUDE.md, .gitignore, library entries, README, text files in docs/ and design/): code goes through an issue` }; // prettier-ignore
    out.push({ real: at.real, rel: at.rel, ...(at.repo ? { repo: at.repo } : {}), ...(at.parent ? { parent: at.parent } : {}) }); // prettier-ignore
  }
  // The name check runs on the resolved path (links followed), the one that opens.
  const message = ownerMessage(
    ni.words,
    ctx,
    out.map((o) => o.rel),
  );
  return typeof message === "string" ? { files: out, message } : message;
}

/** The time of the owner's typed message in this chat that holds `words`, names every file of the
 * order (the rule of #331's `--owner-said`, setup-files.js) and opened no files yet, or why there
 * is none. @param {unknown} given @param {OrderContext} ctx @param {string[]} files
 * @returns {string | { refused: string }} */
function ownerMessage(given, ctx, files) {
  const words = typeof given === "string" ? given.trim() : "";
  if (!words)
    return { refused: "nextIssue.words: copy the owner's words that order this change, word for word from what he typed in this chat" }; // prettier-ignore
  if (!ctx.session) return { refused: "this chat has no id yet to read the owner's words from" };
  const found = textsHolding(words, ctx.typed);
  if (!found.length) return { refused: `"${words}" is not words the owner typed in this chat` };
  const holding = found.filter((t) => !filesNotNamed(t.text, files).length);
  if (!holding.length)
    return { refused: `the owner's message with these words does not name ${filesNotNamed(found.at(-1)?.text ?? "", files).join(", ")}: an order opens only the files his message names` }; // prettier-ignore
  const state = readOwnState(ctx.projectDir);
  const fresh = holding.filter((t) => !messageSpent(state, String(ctx.session), t.at)).at(-1);
  if (!fresh)
    return { refused: "the owner's message with these words already opened files once: one message opens files once" }; // prettier-ignore
  return fresh.at;
}

/** Open the order's files for this chat until its turn ends; the answer's line.
 * @param {OrderContext} ctx @param {{ files: OrderFile[], message: string }} order @returns {string} */
export function openOrder(ctx, order) {
  const ok = openForOrder(ctx.projectDir, {
    session: String(ctx.session),
    message: order.message,
    files: order.files,
  });
  const names = order.files.map((f) => f.rel).join(", ");
  return ok
    ? `Open until this turn ends, for every agent of this chat: ${names}. Change them now in the repo's own folder; the next real issue takes them along.`
    : `The files were not opened (the message already opened files, or the list could not be written): ${names}.`;
}

/** After a flow move (#334): a move past Screening ends the setup; a move to Done of an issue whose
 * change did not land ends it without landing, so the changes it took go back on the list.
 * @param {{ op: string, to?: string, issue?: string | number }} input
 * @param {boolean} landed the issue's change landed (FlowState.landing) before the move
 * @param {string | number | undefined} issue the key the store resolved @param {string} projectDir
 * @param {{ outside?: boolean, post?: (issue: string, body: string) => string | null }} [o] built
 *   outside the hub: a move into Contract posts the waiting changes on the issue as a comment
 * @returns {string[]} lines for the answer */
export function afterFlow(input, landed, issue, projectDir, o = {}) {
  if (input.op !== "flow" || issue === undefined) return [];
  if (input.to && input.to !== "screening") endSetup(projectDir);
  if (input.to === "done" && !landed && !giveBack(projectDir, String(issue)))
    return [`own folder: the changes issue ${String(issue)} took could not be given back (the list of changes could not be saved); run the move again to give them back`]; // prettier-ignore
  if (input.to !== "contract" || !o.outside || !o.post) return [];
  const post = o.post;
  return ownFolders(projectDir)
    .filter((f) => !f.parent)
    .flatMap((f) => {
      try {
        return takeOwnChanges({ main: f.root, target: f.root, issue: String(issue), outside: true, post: (b) => post(String(issue), b) }); // prettier-ignore
      } catch (e) {
        return [e instanceof Error ? e.message : String(e)];
      }
    });
}
