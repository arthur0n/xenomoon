// `node ui/server/cli/weekly-test-card.js` (#326 F14): asks the running hub to make its one fixed
// test card (one fake hole) on the same path as a weekly run. The hub is the one writer of its
// cards file: with no hub running this command says so and writes nothing.
import { fileURLToPath } from "node:url";
import { hubPort } from "./hub.js";

const ASK_MS = 30000;

/**
 * Ask the hub on `port` for the test card; the exit code.
 * @param {{ port?: number, fetchImpl?: typeof fetch, log?: (line: string) => void }} [o]
 * @returns {Promise<number>} */
export async function testCard(o = {}) {
  const { port = hubPort(process.env.XENOMOON_HUB_PORT), fetchImpl = fetch, log = console.log } = o; // prettier-ignore
  try {
    const res = await fetchImpl(`http://127.0.0.1:${String(port)}/api/hub/weekly-test-card`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(ASK_MS),
    });
    const raw = /** @type {unknown} */ (await res.json());
    const body = /** @type {{ made?: unknown } | null} */ (raw);
    const made = res.status === 200 && body?.made === true;
    log(made ? "The hub made the test card." : "The hub made no test card (no framework project, or a private file could not be written)."); // prettier-ignore
    return made ? 0 : 1;
  } catch {
    log("No hub is running: no test card was made, nothing was written.");
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await testCard();
