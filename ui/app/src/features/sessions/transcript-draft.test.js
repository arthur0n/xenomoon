// makeTranscriptDraft: set merges; clear empties every field; an equal set notifies nobody; the
// draft does not depend on the window being open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { editable, makeTranscriptDraft, transcriptDraft } from "./transcript-draft.js";
import { modals } from "../../core/modals.js";

void test("set merges a patch into the draft", () => {
  const d = makeTranscriptDraft();
  d.set({ title: "t" });
  d.set({ text: "x", error: "e" });
  assert.deepEqual(d.get(), { title: "t", building: "", text: "x", error: "e", saving: false });
});

void test("clear resets every field", () => {
  const d = makeTranscriptDraft();
  d.set({ title: "t", building: "b", text: "x", error: "e", saving: true });
  d.clear();
  assert.deepEqual(d.get(), { title: "", building: "", text: "", error: "", saving: false });
});

void test("a set with equal values keeps the state and notifies nobody", () => {
  const d = makeTranscriptDraft();
  d.set({ title: "t" });
  const before = d.get();
  let calls = 0;
  d.api.subscribe(() => {
    calls++;
  });
  d.set({ title: "t", text: "" });
  assert.equal(calls, 0);
  assert.equal(d.get(), before);
});

// The page's own instance and the page's own modals store, the pair TranscriptModal uses: a close
// that cleared the draft (anywhere it is wired at load) would fail here.
void test("the draft is still there after the page window opens and closes", () => {
  try {
    modals.open("transcript");
    transcriptDraft.set({ title: "t", text: "x", error: "e" });
    modals.close("transcript");
    assert.deepEqual(transcriptDraft.get(), {
      title: "t",
      building: "",
      text: "x",
      error: "e",
      saving: false,
    });
    modals.open("transcript");
    assert.equal(transcriptDraft.get().text, "x");
  } finally {
    modals.close("transcript");
    transcriptDraft.clear();
  }
});

void test("the fields are editable only while no save is pending; a failed save gives them back intact", () => {
  const d = makeTranscriptDraft();
  d.set({ title: "t", text: "x" });
  assert.equal(editable(d.get()), true);
  d.set({ saving: true });
  assert.equal(editable(d.get()), false);
  d.set({ error: "failed", saving: false });
  assert.equal(editable(d.get()), true);
  assert.equal(d.get().text, "x");
});
