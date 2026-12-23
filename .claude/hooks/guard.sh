#!/usr/bin/env bash
# PreToolUse (Edit|Write|MultiEdit|NotebookEdit). Exit 2 = block. Fails CLOSED.
in=$(cat)
command -v jq >/dev/null || { echo "Blocked: jq missing, guard fails closed." >&2; exit 2; }
f=$(echo "$in" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')
lf="/$(echo "$f" | tr 'A-Z' 'a-z')"   # leading / so relative paths match the */ patterns
case "$lf" in
  *.env|*/.env*|*.envrc|*.pem|*.key|*/.npmrc|*/.ssh/*|*credentials*)
    echo "Blocked: $f looks like a secrets file." >&2; exit 2;;
  */.claude/settings*.json|*/.claude/hooks/*|*/.claude/agents/*|*/scripts/verify.sh|*/scripts/milestone-loop.sh|*/.github/*|*/claude.md|*/agents.md)
    echo "Blocked: $f is a protected harness file (owner-directed changes only)." >&2; exit 2;;
esac
exit 0
