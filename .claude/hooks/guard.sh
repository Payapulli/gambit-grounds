#!/usr/bin/env bash
# PreToolUse (Edit|Write|MultiEdit|NotebookEdit). Exit 2 = block. Fails CLOSED.
# Rules: path (symlinks and ../ resolved) must be inside the project; secrets and harness files are protected.
in=$(cat)
{ command -v jq >/dev/null && command -v python3 >/dev/null; } || { echo "Blocked: jq/python3 missing, guard fails closed." >&2; exit 2; }
f=$(echo "$in" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')
[ -z "$f" ] && exit 0
root=${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}
[ -n "$root" ] || { echo "Blocked: cannot determine project root." >&2; exit 2; }
rroot=$(python3 -I -c 'import os,sys;print(os.path.realpath(sys.argv[1]))' "$root")
real=$(python3 -I -c 'import os,sys;print(os.path.realpath(os.path.join(sys.argv[2],sys.argv[1])))' "$f" "$rroot")
case "$real" in "$rroot"/*) ;; *) echo "Blocked: $f is outside the project." >&2; exit 2;; esac
lf="/$(echo "$real" | tr 'A-Z' 'a-z')"
case "$lf" in
  *.env|*/.env*|*.envrc|*.pem|*.key|*/.npmrc|*/.ssh/*|*credentials*)
    echo "Blocked: $f looks like a secrets file." >&2; exit 2;;
  */.git/*|*/.claude/settings*.json|*/.claude/hooks/*|*/.claude/agents/*|*/.claude/skills/*|*/scripts/verify.sh|*/scripts/milestone-loop.sh|*/.github/*|*/claude.md|*/agents.md)
    echo "Blocked: $f is a protected harness file (owner-directed changes only)." >&2; exit 2;;
esac
exit 0
