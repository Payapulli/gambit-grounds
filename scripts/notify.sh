#!/usr/bin/env bash
# Mac notifications: a task merged, the loop stopped, or the milestone is ready.
# Start:  nohup scripts/notify.sh >/dev/null 2>&1 &      Stop:  kill $(cat ~/gambit-grounds/logs/notify.pid)
# Reads GitHub's main branch via the API (no git commands in the loop's checkout). Exits after 12h.
ROOT="${GG_ROOT:-$HOME/gambit-grounds}"; cd "$ROOT" || exit 1; mkdir -p logs
export GH_CONFIG_DIR="${GH_CONFIG_DIR:-$HOME/.config/gh-personal}"
PIDF=logs/notify.pid
if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF" 2>/dev/null)" 2>/dev/null; then echo "notifier already running"; exit 0; fi
echo $$ > "$PIDF"; trap 'rm -f "$PIDF"' EXIT
# values are passed to AppleScript as arguments (never spliced into the script) and stripped to printable text
notify() {
  local sub msg; sub=$(printf '%s' "$1" | tr -cd '[:print:]' | cut -c1-80); msg=$(printf '%s' "$2" | tr -cd '[:print:]' | cut -c1-160)
  osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title "Gambit Grounds" subtitle (item 1 of argv) sound name "Glass"' -e 'end run' -- "$sub" "$msg" >/dev/null 2>&1
}
main_tasks() { perl -e 'alarm 25; exec @ARGV' gh api -H 'Accept: application/vnd.github.raw' 'repos/Payapulli/gambit-grounds/contents/backlog/tasks.json?ref=main' 2>/dev/null; }
count_done() { jq '[.tasks[]|select(.id!="T-000" and .status=="done")]|length' 2>/dev/null; }
running() { pgrep -f 'bash scripts/milestone-loop.sh' >/dev/null && echo 1 || echo 0; }
[ -n "${NOTIFY_SOURCE_ONLY:-}" ] && return 0 2>/dev/null
prev=$(main_tasks | count_done); prev=${prev:-0}; was=$(running); cp_sent=0; end=$(( $(date +%s) + 43200 ))
while [ "$(date +%s)" -lt "$end" ]; do
  sleep 30
  t=$(main_tasks); n=$(printf '%s' "$t" | count_done)
  if [ -n "$n" ] && [ "$n" -gt "$prev" ]; then notify "Progress" "$n of 8 tasks done and merged to main"; prev=$n; fi
  r=$(running)
  if [ "$was" = 1 ] && [ "$r" = 0 ]; then
    why=$(grep -vE 'Terminated|^pass ' logs/loop-run.out 2>/dev/null | tail -1); notify "Build loop stopped" "${why:-stopped}"
  fi
  was=$r
  if [ "$cp_sent" = 0 ] && [ "$(printf '%s' "$t" | jq -r .milestone_checkpoint 2>/dev/null)" = true ]; then notify "MVP ready" "Open docs/BRIEFING.md to try it"; cp_sent=1; fi
done
