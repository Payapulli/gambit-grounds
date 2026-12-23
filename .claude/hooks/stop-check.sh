#!/usr/bin/env bash
# Stop: never block twice in a row (stop_hook_active) so it cannot loop.
in=$(cat)
[ "$(echo "$in" | jq -r '.stop_hook_active // false')" = "true" ] && exit 0
n=$(jq '[.tasks[]|select(.status=="in_progress")]|length' backlog/tasks.json 2>/dev/null || echo 0)
if [ "$n" -gt 0 ]; then
  echo '{"decision":"block","reason":"A task is in_progress. Run verify-task and update backlog/tasks.json and docs/PROGRESS.md before stopping."}'
fi
exit 0
