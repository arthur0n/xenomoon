// Composer, dropped files (#310): the whole chat box is the drop area; a text file shows as a chip
// with its name and size and goes out in `files` with its name on the turn; a file of another kind
// is refused with one line under the chips; the chips sit in their own guard.
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { makeStore } from "../../core/store.js";
import { PartGuard } from "../../components/PartGuard.jsx";
import { MAX_FILES, WHY } from "../../../../lib/dropped-files.js";
import Composer from "./Composer.jsx";
import ComposerFiles from "./ComposerFiles.jsx";
import { appendToComposer, fillComposer } from "./composer-text.js";

afterEach(cleanup);

/** Fire a drag event carrying `files` on `el`. @param {Element} el @param {string} type
 * @param {File[]} files */
function drag(el, type, files) {
  const e = new domWindow.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files } });
  act(() => {
    el.dispatchEvent(/** @type {Event} */ (/** @type {unknown} */ (e)));
  });
}

/** Let the file reads finish and React render them. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

void test("a dropped text file shows as a chip, then goes out in files with no typed text", async () => {
  /** @type {object[]} */
  const sent = [];
  const store = makeStore({ newCid: () => "c1" });
  const { container } = mount(<Composer send={(m) => sent.push(m)} store={store} />);
  const box = /** @type {Element} */ (container.querySelector(".composer-inner"));
  drag(box, "dragover", []);
  assert.ok(box.classList.contains("drop-over"), "lit while a file is over it");
  drag(box, "drop", [new File(["hello"], "notes.md", { type: "text/markdown" })]);
  await settle();
  assert.ok(!box.classList.contains("drop-over"));
  assert.equal(container.querySelector(".attach-file")?.textContent, "notes.md 5 B");
  act(() => {
    /** @type {HTMLButtonElement} */ (container.querySelector("#send-btn")).click();
  });
  assert.deepEqual(sent, [
    {
      type: "user_input",
      text: "",
      images: [],
      files: [{ name: "notes.md", kind: "text", content: "hello" }],
      cid: "c1",
    },
  ]);
  assert.deepEqual(store.getState().pendingTurns, [{ cid: "c1", text: "", files: ["notes.md"] }]);
  assert.equal(container.querySelector(".attach-file"), null, "the chips are cleared");
});

void test("a chip's or another feature's fill sent unchanged is marked built; edited by the owner it is not (#319)", async () => {
  /** @type {Record<string, unknown>[]} */
  const sent = [];
  const push = (/** @type {object} */ m) => sent.push(/** @type {Record<string, unknown>} */ (m));
  const { container } = mount(<Composer send={push} store={makeStore()} />);
  const input = /** @type {HTMLTextAreaElement} */ (container.querySelector("#composer-input"));
  const chip = /** @type {HTMLButtonElement} */ (container.querySelector(".chip[data-fill^='I hit a bug']")); // prettier-ignore
  /** Run `fn` inside act. @param {() => void} fn */
  const run = (fn) => {
    act(() => {
      fn();
    });
  };
  const sendIt = () => {
    run(() => {
      /** @type {HTMLButtonElement} */ (container.querySelector("#send-btn")).click();
    });
  };
  run(() => {
    chip.click();
  });
  sendIt();
  run(() => {
    chip.click();
  });
  input.value = input.value.replace("<describe it>", "the login page is down");
  sendIt();
  run(() => {
    fillComposer("triage #84");
  });
  await settle();
  sendIt();
  input.value = "a bug in checkout ";
  run(() => {
    appendToComposer("@x");
  });
  sendIt();
  assert.deepEqual(
    sent.map((m) => [m.text, m.built]),
    [
      [chip.dataset.fill, true],
      ["I hit a bug: the login page is down — turn it into a clean, triage-ready issue", undefined],
      ["triage #84", true],
      ["a bug in checkout  @x", undefined],
    ],
  );
});

void test("a file of another kind and a binary text file are refused, one line each", async () => {
  const { container } = mount(<Composer send={() => {}} store={makeStore()} />);
  const box = /** @type {Element} */ (container.querySelector(".composer-inner"));
  drag(box, "drop", [
    new File(["PK"], "a.zip", { type: "application/zip" }),
    new File([new Uint8Array([104, 0, 105])], "b.txt", { type: "text/plain" }),
  ]);
  await settle();
  const lines = [...container.querySelectorAll("#composer-refused div")].map((d) => d.textContent);
  assert.deepEqual(lines, [`"a.zip": ${WHY.type}`, `"b.txt": ${WHY.binary}`]);
  assert.equal(container.querySelectorAll(".attach-chip").length, 0);
});

void test("a dropped PDF shows as a chip; a locked one and one over 100 pages are refused", async () => {
  /** @param {number} n @param {string} [extra] */
  const pdf = (n, extra = "") =>
    `%PDF-1.4\n<< /Type /Pages /Kids [] /Count ${n} >>\ntrailer\n<< /Root 1 0 R${extra} >>\n`;
  const { container } = mount(<Composer send={() => {}} store={makeStore()} />);
  const box = /** @type {Element} */ (container.querySelector(".composer-inner"));
  drag(box, "drop", [new File([pdf(3)], "a.pdf", { type: "application/pdf" })]);
  await settle();
  drag(box, "drop", [
    new File([pdf(1, " /Encrypt 5 0 R")], "l.pdf", { type: "application/pdf" }),
    new File([pdf(98)], "b.pdf", { type: "application/pdf" }),
  ]);
  await settle();
  assert.match(container.querySelector(".attach-file")?.textContent ?? "", /^a\.pdf /);
  assert.equal(container.querySelectorAll(".attach-file").length, 1);
  const lines = [...container.querySelectorAll("#composer-refused div")].map((d) => d.textContent);
  assert.deepEqual(lines.sort(), [`"b.pdf": ${WHY.pdfPages}`, `"l.pdf": ${WHY.locked}`]);
});

void test("21 dropped files: 20 become chips, the 21st gets a refused line", async () => {
  const { container } = mount(<Composer send={() => {}} store={makeStore()} />);
  const box = /** @type {Element} */ (container.querySelector(".composer-inner"));
  const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => new File(["x"], `${i}.txt`));
  drag(box, "drop", files);
  await settle();
  assert.equal(container.querySelectorAll(".attach-file").length, MAX_FILES);
  assert.equal(container.querySelector("#composer-refused")?.textContent, `"20.txt": ${WHY.count}`);
});

void test("a text file over the room left in the chat is refused", async () => {
  const store = makeStore();
  store.dispatch({ type: "context", percentage: 99, totalTokens: 199999, maxTokens: 200000 });
  const { container } = mount(<Composer send={() => {}} store={store} />);
  const box = /** @type {Element} */ (container.querySelector(".composer-inner"));
  drag(box, "drop", [new File(["x".repeat(30)], "a.txt", { type: "text/plain" })]);
  await settle();
  assert.equal(container.querySelector("#composer-refused")?.textContent, `"a.txt": ${WHY.room}`);
});

void test("a dropped image the browser cannot open (e.g. HEIC) is refused with a line", async () => {
  const realImage = globalThis.Image;
  // The browser's decode of a HEIC fails: onerror, never onload.
  globalThis.Image = /** @type {never} */ (
    class {
      /** @type {(() => void) | null} */ onerror = null;
      /** @param {string} _v */
      set src(_v) {
        setTimeout(() => this.onerror?.(), 0);
      }
    }
  );
  try {
    const { container } = mount(<Composer send={() => {}} store={makeStore()} />);
    const box = /** @type {Element} */ (container.querySelector(".composer-inner"));
    drag(box, "drop", [new File(["x"], "photo.heic", { type: "image/heic" })]);
    await settle();
    assert.equal(container.querySelector("#composer-refused")?.textContent, `"photo.heic": ${WHY.image}`); // prettier-ignore
    assert.equal(container.querySelectorAll(".attach-chip").length, 0);
  } finally {
    globalThis.Image = realImage;
  }
});

void test("a crash in the file chips shows the guard's message, not a blank composer", () => {
  const original = console.error;
  console.error = () => {};
  try {
    const bad = /** @type {never} */ (null);
    const { container } = mount(
      <PartGuard part="file list">
        <ComposerFiles slots={bad} refused={[]} onRemove={() => {}} />
      </PartGuard>,
    );
    assert.match(container.textContent, /The file list stopped working\./);
  } finally {
    console.error = original;
  }
});
