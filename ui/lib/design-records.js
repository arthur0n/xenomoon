/** The record-change part of a Design's DB line (#333): a planned change of records is written as
 * `records: <how many> run: \`<command>\` trial: \`<trial run>\` undo: \`<undo>\``. The number is the
 * plan; the card's number comes from the trial run made right before it. Pure: no file system.
 * checkDesign (design-record.js) refuses a malformed part; the hook's records gate
 * (records-gate.js) reads the commands it names. */
import { parseDesignPackages } from "./design-packages.js";
import { lexCommands, stripRunWords } from "./shell-read.js";

/** The words of `cmd` from its real executable on, read by the shell reader the records gate uses;
 * none when it is not ONE plain command (`a && b`, a pipe, `;`, a substitution, a `-c` string).
 * @param {string} cmd @returns {string[]} */
export function commandWords(cmd) {
  try {
    const cmds = lexCommands(cmd);
    const [one] = cmds;
    if (cmds.length !== 1 || !one || one.via) return [];
    return stripRunWords(one.argv);
  } catch {
    return [];
  }
}

/** The one form a Design writes a record change in (shown in the refusal). */
export const RECORDS_FORM = "records: <how many> run: `<command>` trial: `<trial run>` undo: `<undo>`"; // prettier-ignore

/** One planned record change of a Design.
 * @typedef {{ count: number, command: string, trial: string, undo: string }} DesignRecords */

const START = /(?<![\w-])records:/gi;
const PART = /^records:\s*(\d+)\s+run:\s*`([^`]+)`\s+trial:\s*`([^`]+)`\s+undo:\s*`([^`]+)`/i;

/** The record changes a DB line names, and the parts that are not in the form.
 * @param {unknown} db the Design's DB line @returns {{ records: DesignRecords[], malformed: string[] }} */
export function parseDesignRecords(db) {
  /** @type {DesignRecords[]} */ const records = [];
  /** @type {string[]} */ const malformed = [];
  const text = typeof db === "string" ? db : "";
  for (const m of text.matchAll(START)) {
    const rest = text.slice(m.index);
    const p = PART.exec(rest);
    const [, n, command, trial, undo] = p ?? [];
    if (!p || !n || !command?.trim() || !trial?.trim() || !undo?.trim()) {
      malformed.push(rest.split("\n")[0]?.slice(0, 80) ?? "records:");
      continue;
    }
    // The gate reads `run` (and the agent runs `trial`) as one command: several are refused.
    const many = [["run", command], ["trial", trial]].filter(([, c]) => !commandWords(c ?? "").length); // prettier-ignore
    if (many.length) {
      malformed.push(`${many.map(([k, c]) => `${k}: \`${c}\``).join(", ")} is not one plain command (no &&, |, ; or substitution)`); // prettier-ignore
      continue;
    }
    records.push({ count: Number(n), command: command.trim(), trial: trial.trim(), undo: undo.trim() }); // prettier-ignore
  }
  return { records, malformed };
}

/** Why the lines of a Design hold a package change or a record change in a wrong form, or null.
 * @param {{ external?: string, db?: string }} lines @returns {string | null} */
export function designPartsError(lines) {
  const pkg = parseDesignPackages(lines.external ?? "").malformed;
  if (pkg.length) return `the line "External" has a package change in a wrong form: ${pkg.join(" ")}`; // prettier-ignore
  const rec = parseDesignRecords(lines.db).malformed;
  if (rec.length) return `the line "DB" has a record change in a wrong form: ${rec.join(" ")}. Write it as ${RECORDS_FORM}.`; // prettier-ignore
  return null;
}
