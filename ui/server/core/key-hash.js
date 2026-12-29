// A session key's hash (#312): pause.json keeps it beside each saved session id, never the key
// itself, so after a restart only the tab that held that key gets the resumed session back.
import { createHash, timingSafeEqual } from "node:crypto";

/** The SHA-256 of a session key, hex. @param {string} key @returns {string} */
export const hashKey = (key) => createHash("sha256").update(key).digest("hex");

/** True when `key` hashes to `hash`, compared in constant time; false when either is missing.
 * @param {string | undefined} hash @param {string | null} key @returns {boolean} */
export function keyMatches(hash, key) {
  if (!hash || !key) return false;
  const want = Buffer.from(hash, "hex");
  const got = Buffer.from(hashKey(key), "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}
