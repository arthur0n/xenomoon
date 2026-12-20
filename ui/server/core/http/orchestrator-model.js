// /api/orchestrator-model (#210): the Settings window's Orchestrator section reads and saves the
// project's orchestrator model, `orchestratorModel` in its settings file. The server reads it once
// at start (config.js MODEL, where --model= wins), so a saved pick is used from the next start.
import { parseJSON } from "../../../lib/json.js";
import {
  ORCHESTRATOR_MODELS,
  readOrchestratorModel,
  writeProjectSettings,
} from "../../../lib/project-settings.js";

/** @typedef {import("node:http").IncomingMessage} Req */
/** @typedef {import("node:http").ServerResponse} Res */

/** @param {Res} res @param {number} code @param {unknown} body */
function answer(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** The `model` of a JSON body, or "" when there is none. @param {string} text */
function modelOf(text) {
  try {
    const body = /** @type {{ model?: unknown } | null} */ (parseJSON(text));
    return typeof body?.model === "string" ? body.model : "";
  } catch {
    return "";
  }
}

/**
 * The route's GET and POST for one project. GET gives `{ model, choices }`. POST `{ model }` saves
 * a model of the list and answers 200 `{ model }`; any other value: 400, nothing written; a write
 * that fails: 500 `{ error }`.
 * @param {{ projectDir: string }} deps
 * @returns {{ get: () => { model: string, choices: readonly string[] }, post: (req: Req, res: Res) => void }}
 */
export function makeOrchestratorModelRoutes({ projectDir }) {
  return {
    get: () => ({ model: readOrchestratorModel(projectDir), choices: ORCHESTRATOR_MODELS }),
    post: (req, res) => {
      /** @type {Buffer[]} */
      const chunks = [];
      req.on("data", (/** @type {Buffer} */ c) => {
        chunks.push(c);
      });
      req.on("end", () => {
        const model = modelOf(Buffer.concat(chunks).toString("utf8"));
        if (!ORCHESTRATOR_MODELS.includes(model)) {
          answer(res, 400, { error: `model must be one of ${ORCHESTRATOR_MODELS.join(", ")}` });
          return;
        }
        if (!writeProjectSettings(projectDir, { orchestratorModel: model })) {
          answer(res, 500, { error: "Could not save the setting" });
          return;
        }
        answer(res, 200, { model });
      });
    },
  };
}
