// When land calls an own file "unchanged" (moved out of land.js, #224): the same record as the
// text land would write now, by the library reader, and a frontmatter real YAML reads the same.
import { parseFrontmatter } from "../../../lib/frontmatter.js";
import { yamlProblems } from "../../../lib/frontmatter-yaml.js";

/** A record's content without its `generated` stamp (time and author differ on every write) and
 * without the body's end newlines (a record landed before #215 ends with an extra blank line).
 * @param {string} text */
export function comparable(text) {
  const { data, body } = parseFrontmatter(text);
  const rest = { ...data };
  delete rest.generated;
  return JSON.stringify([rest, body.replace(/\n+$/, "")]);
}

/**
 * Whether the file text `old` holds the record `text` holds. Never when real YAML refuses or reads
 * the frontmatter of `old` differently (#224): such an own file is rewritten (or refused when its
 * hash is unknown), never called unchanged.
 * @param {string} old @param {string} text
 */
export const sameRecord = (old, text) =>
  yamlProblems(old).length === 0 && comparable(old) === comparable(text);
