#!/usr/bin/env bash
# Bounded, resumable milestone loop. Each pass is a fresh headless Claude session; state lives in the repo.
# Usage: scripts/milestone-loop.sh   (run with: nohup scripts/milestone-loop.sh &)
# Halt any time:  touch STOP
set -uo pipefail
cd "$(dirname "$0")/.."
export GH_CONFIG_DIR="${GH_CONFIG_DIR:-$HOME/.config/gh-personal}"
MAX_PASSES="${MAX_PASSES:-6}"          # passes per run
MAX_SECONDS="${MAX_SECONDS:-7200}"     # 2h total
PASS_SECONDS="${PASS_SECONDS:-1500}"   # 25 min per pass
mkdir -p logs; LOCK=logs/loop.lock
# Fingerprint of real progress (ignores PROGRESS.md notes and logs): a pass that changes nothing counts as failed.
sig() { { git rev-parse HEAD; git branch --show-current; jq -S -c . backlog/tasks.json
          git diff HEAD -- . ':!docs/PROGRESS.md' ':!logs'; git ls-files -o --exclude-standard | grep -v '^logs/'
          { gh pr list --state all --json number,state,headRefName || echo gh-unavailable; } 2>/dev/null; } 2>/dev/null | shasum | cut -d' ' -f1; }
if [ -e "$LOCK" ] && kill -0 "$(cat $LOCK)" 2>/dev/null; then echo "loop already running"; exit 1; fi
echo $$ > "$LOCK"; trap 'rm -f "$LOCK"' EXIT
start=$(date +%s); pass=0; fails=0
while :; do
  [ -e STOP ] && { echo "STOP file present"; break; }
  [ "$(jq -r '.active_milestone // empty' backlog/tasks.json)" = "" ] && { echo "no active milestone"; break; }
  [ "$(jq -r '.milestone_checkpoint' backlog/tasks.json)" = "true" ] && { echo "checkpoint reached; awaiting owner"; break; }
  [ $pass -ge $MAX_PASSES ] && { echo "pass limit"; break; }
  [ $(( $(date +%s) - start )) -ge $MAX_SECONDS ] && { echo "time limit"; break; }
  [ $fails -ge 2 ] && { echo "two failed passes in a row; see logs"; break; }
  pass=$((pass+1)); log="logs/pass-$(date +%Y%m%d-%H%M%S).log"
  # keep refs fresh; fast-forward main only when it is the current branch and clean (never touches a task branch in progress)
  git fetch -q origin 2>/dev/null
  if [ "$(git branch --show-current)" = main ] && [ -z "$(git status --porcelain -- . ':!logs')" ]; then git pull -q --ff-only origin main 2>/dev/null; fi
  before=$(sig)
  model=$(jq -r '
    . as $d | [.tasks[] | select(.milestone==$d.active_milestone and (.status=="todo" or .status=="in_progress"))][0] as $t
    | if $t==null then "opus"                      # planning a milestone: needs strong reasoning
      elif ($t.attempts // 0) >= 1 then "opus"     # struggling: escalate
      else ($t.model // "sonnet") end' backlog/tasks.json)
  echo "pass $pass model=$model" | tee -a logs/runs.log
  caffeinate -i claude -p --agent tpm --model "$model" --permission-mode dontAsk \
    "Run one milestone-loop pass now." >"$log" 2>&1 &
  pid=$!; ( sleep "$PASS_SECONDS"; pkill -P "$pid" 2>/dev/null; kill "$pid" 2>/dev/null ) & wd=$!
  if wait "$pid" && [ "$before" != "$(sig)" ]; then fails=0
  else fails=$((fails+1)); echo "pass $pass made no progress or failed ($fails in a row)" | tee -a logs/runs.log; fi
  kill "$wd" 2>/dev/null
  scripts/verify.sh >>"$log" 2>&1 || { echo "verify failed after pass; halting"; break; }
done
echo "loop ended after $pass passes"
