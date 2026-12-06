#!/usr/bin/env bash
# Print the git tree id of "HEAD plus the whole working tree" (tracked edits, staged changes,
# untracked non-ignored files; top-level .xenomoon/ left out) of the repo that holds [dir].
# Built on a temporary index, so the real index and working tree are untouched.
# Exit non-zero with one stderr line when dir is not a git repo or has no first commit.
# Every inherited GIT_* is dropped first, so a calling hook's GIT_WORK_TREE cannot pick the repo.
set -u

for v in $(compgen -e GIT_); do unset "$v"; done

dir="${1:-.}"

if ! top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || [ -z "$top" ]; then
  echo "tree-fingerprint: not a git repository: $dir" >&2
  exit 2
fi

if ! git -C "$top" rev-parse --verify --quiet HEAD^{commit} >/dev/null 2>&1; then
  echo "tree-fingerprint: repository has no first commit: $top" >&2
  exit 3
fi

idx=$(mktemp "${TMPDIR:-/tmp}/tree-fingerprint.XXXXXX") || {
  echo "tree-fingerprint: cannot create temporary index" >&2
  exit 4
}
list=$(mktemp "${TMPDIR:-/tmp}/tree-fingerprint-list.XXXXXX") || {
  rm -f "$idx"
  echo "tree-fingerprint: cannot create temporary index" >&2
  exit 4
}
trap 'rm -f "$idx" "$list"' EXIT

export GIT_INDEX_FILE="$idx"

# Never name .xenomoon to `git add`: when it is ignored, `add -A` with it in the pathspec exits 1.
# Tracked files are updated with -u (skipped when none: on an empty index any pathspec fails);
# untracked non-ignored files come from git's own NUL list and are added as literal paths
# (--literal-pathspecs only there, the exclude magic needs pathspecs).
# That list goes through `xargs -0` to `git add --`, so no git 2.25 --pathspec-from-file is needed.
if ! git -C "$top" read-tree HEAD >/dev/null 2>&1 \
  || ! git -C "$top" ls-files -z -- . ':(exclude,top).xenomoon' >"$list" 2>/dev/null \
  || { [ -s "$list" ] \
    && ! git -C "$top" add -u -- . ':(exclude,top).xenomoon' >/dev/null 2>&1; } \
  || ! git -C "$top" ls-files -z --others --exclude-standard -- . ':(exclude,top).xenomoon' \
    >"$list" 2>/dev/null \
  || { [ -s "$list" ] \
    && ! xargs -0 git -C "$top" --literal-pathspecs add -- <"$list" >/dev/null 2>&1; } \
  || ! tree=$(git -C "$top" write-tree 2>/dev/null) || [ -z "$tree" ]; then
  echo "tree-fingerprint: git failed to build the tree for: $top" >&2
  exit 5
fi

printf '%s\n' "$tree"
