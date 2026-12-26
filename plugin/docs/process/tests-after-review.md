# Tests after the review

A recipe for a project whose pull-request tests run once, after the review passed. Without it,
GitHub runs the tests when the pull request opens and again after each review fix, and every run costs
paid minutes.

## The label

The label is `run-tests`, in lower case. The framework reads it by name. A repo without the label
works as before: tests run at the start, and nothing changes.

## What each held workflow has

- It starts only on the `labeled` event of `pull_request`.
- It has `run-name: run-tests`.
- It has no `branches:` and no `paths:` filter.
- It has at least one real job. A skipped job reports Success on GitHub, so it proves nothing.

```yaml
name: tests
run-name: run-tests
on:
  pull_request:
    types: [labeled]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo "the project's tests go here"
```

## What the framework then does

1. Publish puts the label `run-tests` on the pull request after the review passed.
2. It waits for the run.
3. It merges only when every run with the run-name `run-tests` on the reviewed commit has finished, and at least
   one job of them really succeeded. A skipped job is not a success.

If the label cannot be read, the merge is refused. Only a "not found" answer from GitHub means the
label is off.

## Switch it ON

Keep this order:

1. Update every install that publishes the project.
2. Create the label `run-tests`.
3. Merge the workflow change.

## Switch it OFF

Keep this order:

1. Put the workflow back to start at the beginning.
2. Delete the label last.

## GitHub facts the recipe relies on

Taken from GitHub's Actions documentation:

- A skipped job reports Success.
- A `pull_request` run does not start on a pull request with a merge conflict.
- A `pull_request` run does not start outside a `branches:` or `paths:` filter.
- A label put on by `GITHUB_TOKEN` starts no run.
