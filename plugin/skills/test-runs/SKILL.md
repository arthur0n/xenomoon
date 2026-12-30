---
name: test-runs
agents: [developer, tester]
domain: universal
description: Test runs share one machine — every test config caps its workers at 4 from 8 cores up (Vitest, Jest, node --test, every package of a monorepo), smaller machines keep the default, never raise a testTimeout to hide load, changed-files tests while working and the full gate once per agent at the end, started through `full-gate`. Load before you add or edit a test config or a test script, and before you run a full gate.
---

# Test runs share one machine

Several sessions run their test gates at the same time on one machine.
Uncapped, each run starts one worker per core.
The load then goes so high that slow tests go over their time limits from load, not from a bug.

## The rule

- Every test config caps its workers at **4 on a machine with 8 or more cores**.
- A smaller machine (a CI runner, say) keeps the runner's default.
- It holds for Vitest, Jest and `node --test`, in **every package** of a monorepo.
  A package that can run on its own needs its own cap.
- The reason sits in a comment beside the cap.
- A config already under 4 for a reason keeps its value.
- `"50%"` is no cap: it is 6 workers on 12 cores.
  One worker (`fileParallelism: false`, `--runInBand`) is a cap.
- **Never raise a `testTimeout` to hide load.** Cap the workers first, then measure.

## The forms

Vitest, inside `test` of the config:

```js
import { availableParallelism } from "node:os";

export default defineConfig({
  test: {
    // Test runs share one machine: 4 workers from 8 cores up, smaller machines keep the default.
    ...(availableParallelism() >= 8 ? { maxWorkers: 4 } : {}),
  },
});
```

Jest, at the top level of a JS config:

```js
import { availableParallelism } from "node:os";

export default {
  // Test runs share one machine: 4 workers from 8 cores up, smaller machines keep the default.
  ...(availableParallelism() >= 8 ? { maxWorkers: 4 } : {}),
};
```

`node --test`: the script adds `--test-concurrency=4` from 8 cores up and nothing below.
`NODE_OPTIONS` does not take this flag, so a small script prints it:

```js
import { availableParallelism } from "node:os";
// Test runs share one machine: 4 workers from 8 cores up, smaller machines keep the default.
if (availableParallelism() >= 8) console.log("--test-concurrency=4");
```

```json
"test": "node --test $(node scripts/test-concurrency.js) <the test files>"
```

An environment variable such as `VITEST_MAX_WORKERS` overrides the config: do not set it higher.

## How to run tests

- While you work, run only the tests of the files you changed.
- Run the full gate **once per agent, at the end**.

## The full gate waits in one queue

- Start a full gate (the project's validate command) through `full-gate <the gate command>`,
  for example `full-gate npm run validate`.
- Full gates of all projects and sessions on the machine wait in one queue, 2 at a time.
- Start it as a background task with the longest limit (2 hours) and stay until it ends.
- Its lines:
  - `full-gate: waiting for a place in the gate queue (2 at a time): <the gate command>`:
    it waits.
  - `full-gate: still waiting for a place, N min so far`, every 5 minutes: it still waits.
  - `full-gate: the gate starts: <the gate command>`: the gate runs now.
- Waiting is not a failure.
- Exit code 75 with `full-gate: stopped while waiting, the gate did not run`:
  it was stopped while waiting. Start it again; no place is lost.
- Any other exit code is the gate's own.
- In CI (`CI` set, and not `false` or `0`), or without GNU parallel's `sem`,
  `full-gate` runs the gate directly and says so:
  `full-gate: <reason>, the gate runs directly without the queue`.
- The framework's own `npm run validate` already goes through the queue.
- A single test file, or `npm test` alone, does not use the queue.

## Optional, per project

Each project decides these; none is required:

- reusing workers between test files;
- a compile cache;
- `vmThreads`;
- a check that the list of test files is complete.

`isolate: false` is allowed only when the suite passes in the default order
and in three shuffled orders.

## Who checks it

- The review refuses a new or edited test config with no cap.
- The health check (`npm run doctor`) warns on a project with no cap. It never blocks.
- It reads each test command: the variable in front, then its option, then its config file.
- In a file only the runner's own options count, and the last value wins.
  The core-count form above counts.
- Vitest up to 3: a pool option (`maxForks`, `maxThreads`) wins over `maxWorkers`.
  From Vitest 4 pool options are ignored.
- A default config file no command uses is read too.
- What a text read cannot settle is "could not check", with the reason:
  a limit imported or set under a condition, several projects in one config,
  a missing file, a file list or Vitest version that cannot be read.
