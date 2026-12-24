#!/usr/bin/env bash
# One-screen status of the Gambit Grounds build loop. Read-only. Run from anywhere: scripts/status.sh
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# when run from a worktree, look at the main checkout's live state if it exists
[ -d "$HOME/gambit-grounds/logs" ] && ROOT="${GG_ROOT:-$HOME/gambit-grounds}"
cd "$ROOT" || exit 1
export GH_CONFIG_DIR="${GH_CONFIG_DIR:-$HOME/.config/gh-personal}"
G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; D=$'\033[2m'; B=$'\033[1m'; N=$'\033[0m'
pid=$(pgrep -f 'bash scripts/milestone-loop.sh' | head -1)
pass=$(grep -E '^pass [0-9]+ model=' logs/loop-run.out 2>/dev/null | tail -1)
tpm=$(pgrep -f 'claude -p --agent tpm' | head -1)
echo "${B}Gambit Grounds build${N}   $(date '+%a %H:%M:%S')"
echo "----------------------------------------------"
if [ -n "$pid" ]; then
  if [ -n "$tpm" ]; then
    el=$(ps -o etime= -p "$tpm" | tr -d ' ')
    echo "${G}● RUNNING${N}  ${pass:-pass ?}  (this pass has run $el)"
  else echo "${G}● RUNNING${N}  between passes (merging / starting next)"; fi
else
  why=$(grep -vE 'Terminated|^pass ' logs/loop-run.out 2>/dev/null | tail -1)
  [ -e STOP ] && why="STOP file present"
  echo "${R}○ NOT RUNNING${N}  ${why:+($why)}"
fi
last=$(ls -t logs/pass-*.log 2>/dev/null | head -1); now=$(date +%s)
if [ -n "$last" ] && [ -n "$pid" ]; then
  age=$(( (now - $(stat -f %m "$last")) / 60 ))
  [ "$age" -gt 40 ] && echo "${Y}! no new pass output for ${age} min (a long pass is normal; >40 min may be stuck)${N}"
fi
if [ -f backlog/tasks.json ]; then
  total=$(jq '[.tasks[]|select(.id!="T-000")]|length' backlog/tasks.json); done_=$(jq '[.tasks[]|select(.id!="T-000" and .status=="done")]|length' backlog/tasks.json)
  bar=""; i=0; while [ $i -lt "$total" ]; do if [ $i -lt "$done_" ]; then bar="$bar#"; else bar="$bar."; fi; i=$((i+1)); done
  echo; echo "${B}Progress${N}  [$bar] $done_/$total tasks done"
  jq -r '.tasks[]|select(.id!="T-000")|"  \(if .status=="done" then "✓" elif .status=="in_progress" then "▶" elif .status=="blocked" then "✗" else "·" end) \(.id) \(.title[0:62])"' backlog/tasks.json
  [ "$(jq -r .milestone_checkpoint backlog/tasks.json)" = true ] && echo "${G}★ Milestone checkpoint reached: see docs/BRIEFING.md${N}"
fi
[ -s logs/needs-lead.txt ] && { echo; echo "${Y}! NEEDS LEAD: $(head -c 300 logs/needs-lead.txt)${N}"; }
echo; echo "${B}Recent events${N}"; tail -4 logs/runs.log 2>/dev/null | sed 's/^/  /'
cache=logs/.prs.cache
if [ ! -f "$cache" ] || [ $(( now - $(stat -f %m "$cache") )) -gt 45 ]; then
  perl -e 'alarm 10; exec @ARGV' gh pr list --state open --json number,title -q '.[]|"  #\(.number) \(.title[0:60])"' > "$cache.tmp" 2>/dev/null && mv "$cache.tmp" "$cache"
fi
prs=$(cat "$cache" 2>/dev/null); echo; echo "${B}Open PRs${N}"; echo "${prs:-  none}"
echo "${D}stop it: touch ~/gambit-grounds/STOP   |   live view: scripts/watch.sh${N}"
