#!/usr/bin/env node
/* global process */
// SubagentStop contract gate: a worker that wrote a handoff file must relay ONLY
// `<path> — gate PASS|FAIL` (agent-report/SKILL.md — "the handoff is a FILE, not your result
// string"). The contract existed as prose since 2026-07 and was measured ignored (~1.2k-char
// avg prose results vs the ~50-char form) — mechanism over prose, same doctrine as the Codex
// consent hook. Scope is deliberately NARROW: a sub-agent that wrote nothing under
// .xenomoon/handoffs/ is exempt, because a research/Explore answer is LEGITIMATELY prose and a
// blunt global regex would train ignore-the-block. Blocks AT MOST ONCE (stop_hook_active),
// then lets whatever came back through — this is a guardrail against drift, not a sandbox.
// FAIL-OPEN on any parse uncertainty: an unreadable transcript must never wedge a worker.
// #223: only the sub-agent's OWN transcript (`agent_transcript_path`) is read, and a handoff
// write counts only when its tool_result exists and is not an error (a denied write is no write).
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** @param {unknown} v @returns {string} */
const text = (v) => (typeof v === "string" ? v : "");

const HANDOFF = /\.xenomoon\/handoffs\/[^/]+\.md$/;
const WRITE_TOOLS = new Set(["Write", "MultiEdit", "Edit"]);

/**
 * The handoff files the transcript's agent wrote with a successful result, and its final
 * assistant text.
 * @param {string} transcript JSONL
 * @returns {{ handoffs: string[], lastAssistant: string }}
 */
export function scanTranscript(transcript) {
  /** @type {Map<string, string>} tool_use id → handoff path */
  const attempts = new Map();
  /** @type {Set<string>} tool_use ids with a non-error result */
  const succeeded = new Set();
  let lastAssistant = "";
  for (const line of transcript.split("\n")) {
    if (!line) continue;
    /** @type {any} */
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const msg = e?.message;
    if (!msg || typeof msg !== "object") continue;
    const content = Array.isArray(msg.content) ? msg.content : [];
    const isAssistant = e.type === "assistant" || msg.role === "assistant";
    let t = "";
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      if (isAssistant && block.type === "text") t += text(block.text);
      if (isAssistant && block.type === "tool_use" && WRITE_TOOLS.has(block.name)) {
        const fp = text(block.input?.file_path);
        const id = text(block.id);
        if (id && HANDOFF.test(fp)) attempts.set(id, fp);
      }
      if (block.type === "tool_result" && block.is_error !== true) {
        const id = text(block.tool_use_id);
        if (id) succeeded.add(id);
      }
    }
    if (isAssistant && t.trim()) lastAssistant = t.trim();
  }
  const handoffs = new Set();
  for (const [id, fp] of attempts) if (succeeded.has(id)) handoffs.add(fp);
  return { handoffs: [...handoffs], lastAssistant };
}

/**
 * The stop decision. `read` returns a file's text and throws when it cannot.
 * @param {{ agent_transcript_path?: unknown, stop_hook_active?: unknown }} payload
 * @param {(path: string) => string} read
 * @returns {{ decision: "block", reason: string } | null} null = let the stop through
 */
export function reportContractDecision(payload, read) {
  // Already blocked once this stop — never loop a worker that cannot comply.
  if (payload.stop_hook_active) return null;
  const path = text(payload.agent_transcript_path);
  if (!path) return null;
  let transcript;
  try {
    transcript = read(path);
  } catch {
    return null;
  }
  const { handoffs, lastAssistant } = scanTranscript(transcript);
  if (handoffs.length === 0) return null; // no own handoff written → the contract does not apply

  // Compliant: short, names a written handoff path, carries the gate verdict. Tolerant on
  // punctuation (— or -, case), strict on shape — the WHOLE point is that the path + verdict
  // survive result clipping, so a 1.2k-char essay fails even when it contains both.
  const namesPath = handoffs.some((h) => lastAssistant.includes(h.slice(h.indexOf(".xenomoon/"))));
  const hasGate = /gate\s+(PASS|FAIL)/i.test(lastAssistant);
  const short = lastAssistant.length <= 300;
  if (namesPath && hasGate && short) return null;

  return {
    decision: "block",
    reason:
      `agent-report contract: you wrote ${handoffs[0]} — your relayed result must be ONLY ` +
      "`<path> — gate PASS|FAIL` (one line; the file is the handoff, the orchestrator reads it). " +
      "Re-emit exactly that line, nothing else.",
  };
}

/** @returns {boolean} */
function runAsCli() {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runAsCli()) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    /** @type {any} */
    let payload;
    try {
      payload = JSON.parse(input);
    } catch {
      process.exit(0);
    }
    if (!payload || typeof payload !== "object") process.exit(0);
    const d = reportContractDecision(payload, (p) => readFileSync(p, "utf8"));
    if (d) process.stdout.write(JSON.stringify(d));
    process.exit(0);
  });
}
