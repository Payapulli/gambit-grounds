#!/usr/bin/env bash
# PreToolUse: block writes to secret files. Exit 2 = block.
in=$(cat); f=$(echo "$in" | jq -r '.tool_input.file_path // empty')
case "$f" in
  *.env|*/.env.*|*/.ssh/*|*credentials*) echo "Blocked: $f looks like a secrets file." >&2; exit 2;;
esac
exit 0
