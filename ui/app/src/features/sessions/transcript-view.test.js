// The transcript window's rules: the submit check, the request body, the harvest prompt and the
// three outcomes of the save, with the chat message shaped as it is sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyDraft,
  submitCheck,
  harvestPrompt,
  saveOutcome,
  EMPTY_TEXT,
  SAVE_FAILED,
  NOT_SAVED,
} from "./transcript-view.js";

const TAIL =
  "Harvest the new transcript at transcripts/a.md with the researcher in research-transcript mode first, then bring me its recommendations.";

void test("an empty or whitespace text is refused and focuses the text box", () => {
  assert.deepEqual(emptyDraft(), { title: "", building: "", text: "" });
  for (const text of ["", "  \n\t "])
    assert.deepEqual(submitCheck({ ...emptyDraft(), title: "x", text }), {
      error: EMPTY_TEXT,
      focus: "text",
    });
});

void test("a blank title sends the default name", () => {
  assert.deepEqual(submitCheck({ title: "   ", building: "", text: "t" }), {
    body: { name: "transcript", text: "t" },
  });
});

void test("title and text are trimmed in the body", () => {
  assert.deepEqual(submitCheck({ title: "  My Talk ", building: "", text: "\n hi there \n" }), {
    body: { name: "My Talk", text: "hi there" },
  });
});

void test("the prompt names the building only when it is not blank", () => {
  assert.equal(harvestPrompt("transcripts/a.md", ""), TAIL);
  assert.equal(harvestPrompt("transcripts/a.md", "   "), TAIL);
  assert.equal(
    harvestPrompt("transcripts/a.md", " the login page "),
    `We're about to build the login page. ${TAIL}`,
  );
});

void test("a failed request gives the restart text", () => {
  assert.deepEqual(saveOutcome({ ok: false }, "", "c1"), { kind: "error", error: SAVE_FAILED });
});

void test("an answer without a path gives its error, or the default text", () => {
  assert.deepEqual(saveOutcome({ ok: true, data: { error: "invalid name" } }, "", "c1"), {
    kind: "error",
    error: "invalid name",
  });
  assert.deepEqual(saveOutcome({ ok: true, data: {} }, "", "c1"), {
    kind: "error",
    error: NOT_SAVED,
  });
});

// #319: the page built this text, so it carries `built` and is never kept as the owner's request.
void test("a saved transcript gives the prompt and the user_input message with the caller's cid, marked built", () => {
  const out = saveOutcome({ ok: true, data: { path: "transcripts/a.md" } }, "x", "c7");
  const prompt = `We're about to build x. ${TAIL}`;
  assert.deepEqual(out, {
    kind: "saved",
    prompt,
    message: { type: "user_input", text: prompt, cid: "c7", built: true },
  });
});
