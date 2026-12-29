// Message, user turn: the text renders unchanged in one text node (inner line breaks and spaces kept),
// attached images come before it, and the `.msg-user` style keeps those breaks on screen (#104).
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { act } from "react";
import { projectInfo } from "../../core/project-info.js";
import Message from "./Message.jsx";

/** @param {import("../../core/paths.js").PathFolders} folders */
const setFolders = (folders) => {
  act(() => {
    projectInfo.api.setState({ dir: folders.project ?? "", folders, project: null }, true);
  });
};

afterEach(() => {
  cleanup();
  projectInfo.api.setState({ dir: "", folders: {}, project: null }, true);
});

void test("a user entry keeps its inner line breaks and spaces in one text node", () => {
  const { container } = mount(<Message entry={{ kind: "user", text: "a\n  b\nc" }} />);
  const bubble = container.querySelector(".msg-user");
  assert.equal(bubble?.textContent, "a\n  b\nc");
  assert.equal(bubble?.childNodes.length, 1, "one node");
  assert.equal(bubble?.firstChild?.nodeType, 3, "a text node");
});

void test("a user entry with images renders the images, then the text", () => {
  const { container } = mount(
    <Message entry={{ kind: "user", text: "see\nthese", images: ["data:a", "data:b"] }} />,
  );
  const bubble = container.querySelector(".msg-user");
  const srcs = [...(bubble?.querySelectorAll("img.msg-image") ?? [])].map((i) =>
    i.getAttribute("src"),
  );
  assert.deepEqual(srcs, ["data:a", "data:b"]);
  assert.equal(bubble?.lastChild?.nodeType, 3, "the text comes last");
  assert.equal(bubble?.lastChild?.textContent, "see\nthese");
});

void test("a user entry with dropped files shows their names before the text (#310)", () => {
  const { container } = mount(
    <Message entry={{ kind: "user", text: "read", files: ["a.md", "b.pdf"] }} />,
  );
  const names = [...container.querySelectorAll(".msg-user .msg-file")].map((s) => s.textContent);
  assert.deepEqual(names, ["a.md", "b.pdf"]);
  assert.equal(container.querySelector(".msg-user")?.lastChild?.textContent, "read");
});

void test("the .msg-user rule keeps line breaks and wraps long words (read from the stylesheet)", () => {
  // happy-dom computes no layout, so the style is proven from the file itself.
  const css = readFileSync(new URL("./chat.css", import.meta.url), "utf8");
  const start = css.indexOf("\n.msg-user {");
  assert.notEqual(start, -1, "the .msg-user rule exists");
  const block = css.slice(start, css.indexOf("}", start));
  const decls = block
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/[;{]/)
    .map((d) => d.trim().replace(/\s+/g, " "));
  assert.equal(decls.includes("white-space: pre-wrap"), true, "white-space: pre-wrap");
  assert.equal(decls.includes("overflow-wrap: anywhere"), true, "overflow-wrap: anywhere");
});

// #107: a denied banner holds the full target; the view shortens it, also once the folders load.
const DENIED = "A background agent couldn't use Write on `/p/src/a.js` — auto-denied.";

void test("a denied banner shows its path short, also when the folders arrive after it", () => {
  const { container } = mount(<Message entry={{ kind: "banner", text: DENIED, paths: true }} />);
  const banner = () => container.querySelector(".session-banner")?.textContent;
  assert.equal(banner(), DENIED, "full while the folders are unknown");
  setFolders({ project: "/p" });
  assert.equal(banner(), "A background agent couldn't use Write on `src/a.js` — auto-denied.");
});

void test("a banner without paths keeps its folder (it is the information)", () => {
  setFolders({ project: "/p" });
  const text = "session starting in /p";
  const { container } = mount(<Message entry={{ kind: "banner", text }} />);
  assert.equal(container.querySelector(".session-banner")?.textContent, text);
});
