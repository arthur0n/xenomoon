// The one rule that shortens a path for display lives in ui/lib/short-path.js (shared with the hub
// list); this file keeps the pages' import path and the PathFolders type.

export { shortenPath } from "../../../lib/short-path.js";

/** @typedef {import("../../../lib/short-path.js").PathFolders} PathFolders */
