// styles.check.js: pure functions on strings, the folder walk on one temp tree, the script as a child process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkStyles,
  RUNTIME,
  selectorNames,
  staleRuntime,
  unusedSelectors,
} from "./styles.check.js";

/** @param {string} css */
const names = (css) => selectorNames(css).map((s) => s.kind + s.name);

/**
 * @param {string} root
 * @param {Record<string, string>} files repo-relative path → text
 */
function put(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

describe("checkStyles on a temp tree", () => {
  /** @type {string} */
  let root = "";
  /** @type {string[]} */
  let found = [];

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "styles-check-"));
    put(root, {
      "ui/a.css":
        ".used-cls { color: red; }\n#used-id { color: red; }\n.ghost-cls { color: red; }\n#ghost-id { color: red; }\n.side-tab { color: red; }\n.only-in-test { color: red; }\n.from-dist { color: red; }\n",
      "ui/app/dist/stale.css": ".dist-sheet-only { color: red; }\n",
      "ui/app/dist/old.js": "from-dist dist-sheet-only\n",
      "ui/node_modules/p/n.css": ".nm-sheet-only { color: red; }\n",
      "ui/.build-x/b.css": ".build-sheet-only { color: red; }\n",
      "ui/app/src/main.js": "'used-cls used-id xenomoon-side-tab side-tabs my_side-tab'\n",
      "ui/app/src/main.test.js": "'only-in-test'\n",
    });
    found = checkStyles(root, []);
  });
  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("an unused class and id are reported with path, line and the three actions; used ones are not", () => {
    const cls = found.find((f) => f.includes(" .ghost-cls "));
    const id = found.find((f) => f.includes(" #ghost-id "));
    assert.ok(cls?.startsWith("ui/a.css:3 — .ghost-cls is named by no page source: "), cls);
    assert.ok(id?.startsWith("ui/a.css:4 — #ghost-id is named by no page source: "), id);
    for (const f of [cls, id]) {
      assert.match(
        f ?? "",
        /delete the selector, or use the name in a page under ui\/app\/src, or/,
      );
      assert.match(f ?? "", /add its prefix and builder file to RUNTIME in ui\/styles\.check\.js/);
    }
    assert.equal(found.filter((f) => /used-(cls|id)/.test(f)).length, 0);
  });

  test("a name is whole-word: side-tab is unused when sources hold only xenomoon-side-tab, side-tabs, my_side-tab", () => {
    assert.ok(
      found.some((f) => f.startsWith("ui/a.css:5 — .side-tab is named")),
      found.join("\n"),
    );
  });

  test("a name only in a *.test.js source does not count", () => {
    assert.ok(
      found.some((f) => f.includes(" .only-in-test is named")),
      found.join("\n"),
    );
  });

  test("ui/app/dist supplies no name and is not audited as a stylesheet", () => {
    assert.ok(
      found.some((f) => f.includes(" .from-dist is named")),
      found.join("\n"),
    );
    assert.equal(found.filter((f) => f.includes("dist-sheet-only")).length, 0);
  });

  test("node_modules and .build* folders are not audited", () => {
    assert.equal(found.filter((f) => /nm-sheet-only|build-sheet-only/.test(f)).length, 0);
    assert.equal(found.length, 5, found.join("\n"));
  });
});

describe("selectorNames", () => {
  test("rules inside @media and @supports (nested) are read", () => {
    const css =
      "@media (min-width: 1px) { .m { a: b } @supports (display: grid) { #s .t { a: b } } }";
    assert.deepEqual(names(css), [".m", "#s", ".t"]);
  });

  test("a hex colour is not an id, a url with dots is not a class", () => {
    const css =
      ".a { color: #fff }\n.b { background: url(img/bg.v2.png) }\n.c { border: 1px solid #c2a17a; }";
    assert.deepEqual(names(css), [".a", ".b", ".c"]);
  });

  test("pseudo-classes and attribute values are not names", () => {
    assert.deepEqual(names('a:hover, .b:not(.c)::before, [data-x=".fake"], i[title="#nope"] {}'), [
      ".b",
      ".c",
    ]);
  });

  test("a chained selector yields both names, with their own lines", () => {
    assert.deepEqual(selectorNames("\n.a .b > #c {}"), [
      { kind: ".", name: "a", line: 2 },
      { kind: ".", name: "b", line: 2 },
      { kind: "#", name: "c", line: 2 },
    ]);
  });

  test("a comment holding .fake yields nothing and keeps line numbers true", () => {
    const got = selectorNames("/* .fake { } #fake\n */\n.real {}");
    assert.deepEqual(got, [{ kind: ".", name: "real", line: 3 }]);
  });

  test("@keyframes steps and custom property values yield nothing", () => {
    const css =
      "@keyframes k { 0.5% { a: b } from { a: b } .odd { a: b } }\n:root { --x: .5; --y: #abc }\n.z {}";
    assert.deepEqual(names(css), [".z"]);
  });
});

describe("run-time list", () => {
  test("a name with a listed prefix is used; one without is reported", () => {
    const sheets = [{ path: "p.css", text: ".verb-read {}\n.other-x {}" }];
    const got = unusedSelectors(sheets, [""], [{ prefix: "verb-", files: [] }]);
    assert.equal(got.length, 1);
    assert.ok(got[0]?.startsWith("p.css:2 — .other-x is named by no page source"), got[0]);
  });

  test("an entry whose builder holds the prefix only in a comment is stale; a live one and a missing file are told apart", () => {
    const runtime = [{ prefix: "pre-", files: ["live.js", "dead.js", "gone.js"] }];
    const got = staleRuntime(runtime, {
      "live.js": "const c = `pre-${x}`;",
      "dead.js": "// `pre-${x}`\n/* `pre-${y}` */ const c = 1;",
      "gone.js": undefined,
    });
    assert.equal(got.length, 2, got.join("\n"));
    assert.ok(got[0]?.includes("dead.js no longer holds pre-${ outside comments"), got[0]);
    assert.ok(got[0]?.includes('remove the file from the "pre-" entry'), got[0]);
    assert.ok(got[1]?.includes("gone.js cannot be read"), got[1]);
    assert.equal(
      staleRuntime(
        runtime.slice(0, 1).map((r) => ({ ...r, files: ["live.js"] })),
        {
          "live.js": "`pre-${x}`",
        },
      ).length,
      0,
    );
  });

  test("the script exits 1 listing a finding and 0 when clean", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "styles-check-run-"));
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      /** @type {Record<string, string>} */
      const files = {
        "ui/styles.check.js": fs.readFileSync(path.join(here, "styles.check.js"), "utf8"),
        "ui/a.css": ".used {}\n",
        "ui/app/src/main.js": "'used'\n",
      };
      for (const e of RUNTIME)
        for (const f of e.files) files[f] = `${files[f] ?? ""}\`${e.prefix}\${x}\`;\n`;
      put(root, files);
      const run = () =>
        spawnSync(process.execPath, [path.join(root, "ui/styles.check.js")], { encoding: "utf8" });

      const clean = run();
      assert.equal(clean.status, 0, clean.stdout + clean.stderr);
      assert.match(clean.stdout, /^ok /);

      fs.appendFileSync(path.join(root, "ui/a.css"), ".ghost {}\n");
      const dirty = run();
      assert.equal(dirty.status, 1, dirty.stdout + dirty.stderr);
      assert.match(dirty.stdout, /^ui\/a\.css:2 — \.ghost is named by no page source/);
      assert.doesNotMatch(dirty.stdout, /^ok /);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
