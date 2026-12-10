// Thinking (#107): the verb always shows; the detail is shortened by shortenPath with the project
// folders and cut by the shared `.log-detail` rule: a path at its start, a command at its end.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { projectInfo } from "../../core/project-info.js";
import Thinking from "./Thinking.jsx";

beforeEach(() => {
  projectInfo.api.setState({ dir: "/p", folders: { project: "/p" }, project: null }, true);
});
afterEach(() => {
  cleanup();
  projectInfo.api.setState({ dir: "", folders: {}, project: null }, true);
});

const LONG = `/p/${"deep/".repeat(20)}file.js`;

void test("a file path shows short after the verb and is cut at its start", () => {
  const thinking = { active: true, label: "Read", detail: LONG, endCut: false };
  const { container } = mount(<Thinking thinking={thinking} />);
  assert.equal(container.querySelector(".thinking-verb")?.textContent, "Read ·\u00a0");
  const detail = container.querySelector(".thinking-detail");
  assert.equal(detail?.querySelector("bdo")?.textContent, LONG.slice(3));
  assert.equal(detail?.hasAttribute("data-cut"), false, "no end cut");
});

void test("a shell command is marked to be cut at its end", () => {
  const thinking = { active: true, label: "Bash", detail: "ls /p/src", endCut: true };
  const { container } = mount(<Thinking thinking={thinking} />);
  const detail = container.querySelector(".thinking-detail");
  assert.equal(detail?.getAttribute("data-cut"), "end");
  assert.equal(detail?.textContent, "ls src");
});

void test("a label without detail shows alone; an empty label shows thinking…", () => {
  const { container, rerender } = mount(<Thinking thinking={{ active: true, label: "Glob" }} />);
  assert.equal(container.querySelector(".thinking-status")?.textContent, "Glob");
  rerender(<Thinking thinking={{ active: true, label: "" }} />);
  assert.equal(container.querySelector(".thinking-status")?.textContent, "thinking…");
});

void test("the thinking detail shares the start cut and the end cut of .log-detail (stylesheet)", () => {
  // happy-dom computes no layout, so the rule is proven from the file itself.
  // The thinking rules sit in chat.css, the shared cut rules beside .log-detail in activity-log.css.
  const css = ["./chat.css", "../activity/activity-log.css"]
    .map((rel) => readFileSync(new URL(rel, import.meta.url), "utf8"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  /** @param {string} selectors @returns {string[]} the declarations of the rule with these selectors */
  const decls = (selectors) => {
    const at = css.indexOf(`\n${selectors} {`);
    assert.notEqual(at, -1, `rule ${selectors}`);
    return css
      .slice(at, css.indexOf("}", at))
      .split(/[;{]/)
      .map((d) => d.trim().replace(/\s+/g, " "));
  };
  assert.equal(decls(".log-detail,\n.thinking-detail").includes("direction: rtl"), true);
  assert.equal(decls(".log-detail bdo,\n.thinking-detail bdo").includes("direction: ltr"), true);
  const end = decls('.log-row[data-kind="bash"] .log-detail,\n.thinking-detail[data-cut="end"]');
  assert.equal(end.includes("direction: ltr"), true);
  // The row is capped at the chat column and the status and detail may shrink below their text, so
  // the cut can happen; the verb keeps its width. (Real clipping needs a browser.)
  assert.equal(decls(".msg-thinking").includes("max-width: 100%"), true);
  assert.equal(decls(".thinking-status").includes("min-width: 0"), true);
  assert.equal(decls(".thinking-detail").includes("min-width: 0"), true);
  assert.equal(decls(".thinking-verb").includes("flex-shrink: 0"), true);
});
