// lint-layer-borders: the ESLint rule (xenomoon/layer-borders in eslint.config.js) that keeps imports inside
// the layers under ui/: page (ui/app), server (ui/server), shared (ui/lib). LAYERS is the one table of who may
// import whom; INNER_BORDERS refuses one folder of a layer reaching another. It reads relative paths only (`import`, `export … from`, `import()`, `require()`, a plain string or
// a template without `${}`); a path built at run time and type references in comments are not read.
// Accepted limits: an absolute path and a `file:` URL are not read either.
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");

/** @typedef {"ui/app" | "ui/server" | "ui/lib"} Layer */

/** Who may import whom: each layer folder → the layer folders it may import, and the message when it reaches another. */
/** @type {Record<Layer, { may: Layer[], messageId: "page" | "server" | "lib" }>} */
export const LAYERS = {
  "ui/app": { may: ["ui/app", "ui/lib"], messageId: "page" },
  "ui/server": { may: ["ui/server", "ui/lib"], messageId: "server" },
  "ui/lib": { may: ["ui/lib"], messageId: "lib" },
};

/** Inside a layer: a file under `from` never imports a path under `to`. */
/** @type {{ from: string, to: string, messageId: "coreToFeature" }[]} */
export const INNER_BORDERS = [
  { from: "ui/server/core/", to: "ui/server/features/", messageId: "coreToFeature" },
];

const DEADLINE = "../../../../server/core/http/test-deadline.js";
const SHOW = "../server/cli/issuekit-show.js";
const PUSH = "../server/cli/issuekit-push.js";
const HOW_FAR = "../server/cli/how-far.js";
const ISSUEKIT_LIB = "../server/cli/issuekit-lib.js";
const FLOW_TASK = "../server/features/tasks/flow-task.js";
const PAUSE = "../features/tasks/pause.js";
const TASKS_STORE = "../features/tasks/tasks-store.js";

// These cross a border today; the list only shrinks. Test file → the import paths (as written) it may cross with.
/** @type {Record<string, string[]>} */
export const BORDER_DEBT = {
  "ui/app/src/pages/hub/hub-api.test.js": [DEADLINE],
  "ui/app/src/pages/hub/row-ops.test.js": [DEADLINE],
  "ui/lib/commit-gate.test.js": [FLOW_TASK],
  "ui/lib/consequential-gate.issue.test.js": [
    "../server/core/config.js",
    "../server/core/ui-control.js",
  ],
  "ui/lib/flow-reject.test.js": [FLOW_TASK],
  "ui/lib/github-context.test.js": [ISSUEKIT_LIB],
  "ui/lib/issue-kinds.body.test.js": [HOW_FAR, SHOW, PUSH],
  "ui/lib/issue-kinds.gate.test.js": [SHOW, PUSH],
  "ui/lib/issue-kinds.intake.test.js": ["../server/cli/issuekit-record.js"],
  "ui/lib/issue-kinds.test.js": [SHOW, PUSH, HOW_FAR],
  "ui/lib/issue-texts.test.js": ["../server/features/tasks/design-record.js"],
  "ui/lib/workspace.only-child.cells.test.js": [ISSUEKIT_LIB],
  "ui/server/core/first-boot.pause.test.js": [PAUSE],
  "ui/server/core/gh-token.stale.test.js": [TASKS_STORE, "../features/tasks/design-publish.js"],
  "ui/server/core/http/page-file.test.js": ["../../features/hub/server.js"],
  "ui/server/core/session-client-messages.test.js": [TASKS_STORE],
  "ui/server/core/session-permissions.pause.test.js": [PAUSE],
};

const TEST_FILE = /\.test\.jsx?$/;

/** @param {string} file absolute path */
const repoPath = (file) => path.relative(ROOT, file).split(path.sep).join("/");

/**
 * The layer a file sits in, or undefined (tooling such as ui/*.check.js, or outside ui/).
 * @param {string} file absolute path
 * @returns {Layer | undefined}
 */
export function layerOf(file) {
  const folder = repoPath(file).split("/").slice(0, 2).join("/");
  return Object.hasOwn(LAYERS, folder) ? /** @type {Layer} */ (folder) : undefined;
}

/**
 * The message id for one import, or undefined when it is allowed.
 * @param {string} file absolute path of the importing file
 * @param {string} specifier the import path as written
 * @param {Readonly<Record<string, readonly string[]>>} debt repo-relative test file → paths it may cross with
 */
export function verdict(file, specifier, debt) {
  const from = layerOf(file);
  if (!specifier.startsWith(".") || !from) return undefined;
  const target = path.resolve(path.dirname(file), specifier);
  if (TEST_FILE.test(target) && !TEST_FILE.test(file)) return "testImport";
  const to = layerOf(target);
  if (!to) return undefined;
  const rel = repoPath(file);
  const messageId = LAYERS[from].may.includes(to)
    ? INNER_BORDERS.find((b) => rel.startsWith(b.from) && repoPath(target).startsWith(b.to))
        ?.messageId
    : LAYERS[from].messageId;
  if (!messageId) return undefined;
  if (Object.hasOwn(debt, rel) && debt[rel]?.includes(specifier)) return undefined;
  return messageId;
}

/**
 * The path of a plain string or a template without `${}`, else undefined.
 * @param {import("estree").Node | null | undefined} node
 */
function staticPath(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/**
 * The rule, with the debt list it skips (tests pass a shorter one).
 * @param {Readonly<Record<string, readonly string[]>>} debt
 * @returns {import("eslint").Rule.RuleModule}
 */
export function borderRule(debt = BORDER_DEBT) {
  return {
    meta: {
      type: "problem",
      docs: {
        description:
          "Imports stay inside the ui/ layers of LAYERS (ui/server/cli/lint-layer-borders.js).",
      },
      schema: [],
      messages: {
        page: "Page code reaches the server over HTTP through ui/app/src/core/request.js. Code both sides need lives in ui/lib.",
        server:
          "The server serves the built page and never imports page code. Code both sides need lives in ui/lib.",
        lib: "ui/lib is the shared layer and imports neither side. Move the code here, or let the caller pass it in.",
        coreToFeature:
          "ui/server/core imports nothing from ui/server/features. Add the function to that feature's feature.js, its type to ui/server/core/feature-port.js, and call it through features().",
        testImport:
          "A source file never imports a test file. Move the shared piece to a file that is not a test.",
      },
    },
    create(context) {
      const file = path.resolve(context.filename);
      /**
       * @param {import("estree").Node} node
       * @param {import("estree").Node | null | undefined} source
       */
      const check = (node, source) => {
        const specifier = staticPath(source);
        const messageId = specifier === undefined ? undefined : verdict(file, specifier, debt);
        if (messageId) context.report({ node, messageId });
      };
      return {
        ImportDeclaration(node) {
          check(node, node.source);
        },
        ExportNamedDeclaration(node) {
          check(node, node.source);
        },
        ExportAllDeclaration(node) {
          check(node, node.source);
        },
        ImportExpression(node) {
          check(node, node.source);
        },
        CallExpression(node) {
          if (node.callee.type === "Identifier" && node.callee.name === "require") {
            check(node, node.arguments[0]);
          }
        },
      };
    },
  };
}

export const layerBorders = borderRule();
