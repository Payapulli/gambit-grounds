#!/usr/bin/env bash
# Mac notifications: task finished, loop stopped, milestone ready. Run in the background: nohup scripts/notify.sh &
# Stop it with: pkill -f scripts/notify.sh
cd "${GG_ROOT:-$HOME/gambit-grounds}" || exit 1
notify() { osascript -e "display notification \"$2\" with title \"Gambit Grounds\" subtitle \"$1\" sound name \"Glass\"" >/dev/null 2>&1; }
prev_done=$(jq '[.tasks[]|select(.id!="T-000" and .status=="done")]|length' backlog/tasks.json 2>/dev/null || echo 0)
was_running=$(pgrep -f 'bash scripts/milestone-loop.sh' >/dev/null && echo 1 || echo 0); notified_cp=0
while true; do
  sleep 20
  git fetch -q origin 2>/dev/null
  done_=$(git show origin/main:backlog/tasks.json 2>/dev/null | jq '[.tasks[]|select(.id!="T-000" and .status=="done")]|length' 2>/dev/null || echo "$prev_done")
  if [ "${done_:-0}" -gt "${prev_done:-0}" ]; then notify "Progress" "$done_ of 8 tasks done and merged"; prev_done=$done_; fi
  running=$(pgrep -f 'bash scripts/milestone-loop.sh' >/dev/null && echo 1 || echo 0)
  if [ "$was_running" = 1 ] && [ "$running" = 0 ]; then
    why=$(grep -vE 'Terminated|^pass ' logs/loop-run.out 2>/dev/null | tail -1); notify "Build loop stopped" "${why:-stopped}"
  fi
  was_running=$running
  if [ "$notified_cp" = 0 ] && [ -f docs/BRIEFING.md ] && [ "$(jq -r .milestone_checkpoint backlog/tasks.json 2>/dev/null)" = true ]; then notify "MVP ready" "Open docs/BRIEFING.md to try it"; notified_cp=1; fi
done
