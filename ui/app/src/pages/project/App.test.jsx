// The project page on screen: built from server messages it shows a chat message, an approval card
// and the task list; each of its four parts that crashes shows its message while the other three
// stay; a crash outside the parts shows the whole-page message (ProjectPage, as main.jsx mounts it).
import { mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { StrictMode } from "react";
import { projectInfo } from "../../core/project-info.js";
import { ProjectPage } from "./App.jsx";
import { ALL, EXAMPLE, page, quietConsole, resetPage, send, shown } from "./test-page.jsx";

afterEach(resetPage);

void test("the page shows a chat message, an approval card and the task list", () => {
  const c = page(EXAMPLE);
  assert.equal(
    c.querySelector(".main .msg-agent .body")?.textContent?.trim(),
    "The build is green.",
  );
  assert.equal(c.querySelectorAll(".main .card.approval").length, 1);
  assert.deepEqual(
    [...c.querySelectorAll("#tasks-list .task-title")].map((n) => n.textContent),
    ["Write the tests"],
  );
  assert.deepEqual(shown(c), { titles: [], ...ALL });
});

void test("a top bar crash (a pulse snapshot without payload) leaves the other parts", (t) => {
  quietConsole(t);
  const c = page([...EXAMPLE, { type: "pulse", payload: null }]);
  assert.deepEqual(shown(c), { titles: ["The top bar stopped working."], ...ALL, topBar: false });
  assert.equal(c.querySelector(".part-guard")?.tagName, "HEADER");
});

void test("a side panel crash (a task title that is no text) leaves the other parts", (t) => {
  quietConsole(t);
  const bad = { id: "t2", title: { not: "text" }, owner: "agent", status: "pending", created: "" };
  const c = page([...EXAMPLE, { type: "tasks", tasks: [bad] }]);
  const want = { titles: ["The side panel stopped working."], ...ALL, sidePanel: false };
  assert.deepEqual(shown(c), want);
  assert.equal(c.querySelector(".part-guard")?.className, "part-guard sidebar");
});

void test("a chat crash (the composer throws) leaves the other parts", (t) => {
  quietConsole(t);
  /** @returns {import("react").ReactNode} */
  function BrokenComposer() {
    throw new Error("composer failed");
  }
  const c = page(EXAMPLE, <BrokenComposer />);
  assert.deepEqual(shown(c), { titles: ["The chat stopped working."], ...ALL, chatPart: false });
  assert.equal(c.querySelector("main.main > .part-guard") !== null, true, "message inside main");
});

void test("a running publish line that is no text crashes the chat part only (#345)", (t) => {
  quietConsole(t);
  const bad = { taskId: "publish:7", toolUseId: "publish:7", label: "publish", desc: { not: "text" }, started: 0, background: true }; // prettier-ignore
  const c = page([...EXAMPLE, { type: "running", agents: [bad] }]);
  assert.deepEqual(shown(c), { titles: ["The chat stopped working."], ...ALL, chatPart: false });
});

void test("an activity panel crash (an agent label that is no text) leaves the other parts", (t) => {
  quietConsole(t);
  const line = {
    type: "extAgent",
    agentId: "kimi",
    label: { not: "text" },
    phase: "done",
    text: "x",
  };
  const c = page([...EXAMPLE, line]);
  const want = { titles: ["The activity panel stopped working."], ...ALL, activityPanel: false };
  assert.deepEqual(shown(c), want);
  assert.equal(c.querySelector(".part-guard")?.className, "part-guard activity");
});

void test("a setup notice crash (a needsSetup that throws) leaves the other parts", (t) => {
  quietConsole(t);
  projectInfo.api.setState({
    project: /** @type {import("../../../../lib/types.js").ProjectState} */ (
      /** @type {unknown} */ ({
        name: "p",
        dir: "/p",
        found: true,
        designDocs: [],
        library: [],
        scenes: [],
        scripts: [],
        agents: [],
        skills: [],
        get needsSetup() {
          throw new Error("needsSetup failed");
        },
      })
    ),
  });
  const c = page(EXAMPLE);
  assert.deepEqual(shown(c), { titles: ["The setup notice stopped working."], ...ALL });
  assert.equal(
    c.querySelector("main.main > .part-guard + #chat-scroll") !== null,
    true,
    "above the chat",
  );
});

void test("a crash outside the parts shows the whole-page message", (t) => {
  quietConsole(t);
  // No start panels given: the page reads the window, and here matchMedia fails.
  t.mock.method(window, "matchMedia", () => {
    throw new Error("matchMedia is blocked");
  });
  const c = mount(
    <StrictMode>
      <ProjectPage send={send} />
    </StrictMode>,
  ).container;
  assert.equal(
    c.querySelector(".part-guard-page .part-guard-title")?.textContent,
    "The project page stopped working.",
  );
  assert.equal(c.querySelector(".app") === null, true, "the page is replaced by the message");
});
