// Above 50 parts the owner is asked first (#345; this replaces #276's "no size limit"). The parts are
// counted before the first Claude run, reused parts left out. Above the limit the command starts no
// Claude, saves nothing and stops with one fixed line the publish side reads (readAsk). The owner's
// yes is `--owner-yes <full commit>`: it holds for exactly that commit. The tool cannot check who
// typed it: only the owner's yes counts.

/** The most parts a review runs without asking. */
export const ASK_ABOVE = 50;
/** The start of the fixed line of an ask. */
export const ASK_MARK = "SECURITY-REVIEW-ASK";

/** The fixed line of an ask. @param {number} parts @param {string} commit */
export const askLine = (parts, commit) => `${ASK_MARK} parts=${parts} commit=${commit}`;

/** The ask in a command's output, or null when it holds none.
 * @param {string} text @returns {{ parts: number, commit: string } | null} */
export function readAsk(text) {
  const m = new RegExp(`^${ASK_MARK} parts=(\\d+) commit=([0-9a-f]{40,64})$`, "m").exec(text);
  return m ? { parts: Number(m[1]), commit: m[2] ?? "" } : null;
}

/** Whether the review of `commit` must ask first: more than `above` (ASK_ABOVE; a test passes a
 * smaller one) parts to run, and no `--owner-yes` of exactly that commit. @param {number} toRun
 * @param {string} commit @param {string | undefined} ownerYes @param {number} [above] */
export const mustAsk = (toRun, commit, ownerYes, above = ASK_ABOVE) =>
  toRun > above && ownerYes !== commit;

/** Why an `--owner-yes` given is refused ("" when it names exactly `commit`).
 * @param {string} ownerYes @param {string} commit */
export const ownerYesRefusal = (ownerYes, commit) =>
  ownerYes === commit
    ? ""
    : `STOP — --owner-yes names ${ownerYes || "no commit"}, not the commit reviewed now (${commit}). The owner's yes holds for that one commit only, written in full.`; // prettier-ignore

/** The line the review prints on STDOUT before each part it runs (#345): "part N of M", M the
 * parts to run (reused ones left out). Never a title, file or line of a finding. STDOUT, so a
 * refusal's text (stderr) keeps its STOP line. @param {number} n @param {number} m */
export const partLine = (n, m) => `part ${n} of ${m}`;

/** The "part N of M" of a printed line, or null. @param {string} line
 * @returns {{ n: number, m: number } | null} */
export function readPartLine(line) {
  const r = /^part (\d+) of (\d+)$/.exec(line.trim());
  return r ? { n: Number(r[1]), m: Number(r[2]) } : null;
}
