#!/usr/bin/env bash
# Supervisor: keeps the milestone loop going through the blockers we have actually seen, and tells a human only when it cannot self-heal.
# Start: nohup scripts/supervise.sh > logs/supervise.out 2>&1 &     Stop: touch STOP (also stops the loop)
# Safety: bounded (MAX_RESTARTS), never merges, never edits protected harness files, never widens permissions; no network except gh (read).
ROOT="${GG_ROOT:-$HOME/gambit-grounds}"; cd "$ROOT" || exit 1; mkdir -p logs
export GH_CONFIG_DIR="${GH_CONFIG_DIR:-$HOME/.config/gh-personal}"
MAX_RESTARTS="${MAX_RESTARTS:-8}"; NEEDS=logs/needs-lead.txt; SEEN=logs/needs-lead.seen
notify() { # argv-passed and sanitised, same as notify.sh
  local sub msg; sub=$(printf '%s' "$1" | tr -cd '[:print:]' | cut -c1-80); msg=$(printf '%s' "$2" | tr -cd '[:print:]' | cut -c1-160)
  osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title "Gambit Grounds" subtitle (item 1 of argv) sound name "Basso"' -e 'end run' -- "$sub" "$msg" >/dev/null 2>&1; }
log() { echo "supervisor $(date +%T): $*"; }

# 1. Self-heal what we have seen before (each item here caused a real stall).
heal() {
  git restore docs/screenshots 2>/dev/null                       # e2e regenerates screenshots; agents may not discard them
  rm -f .tmp-pr*.md .tmp-review*.md 2>/dev/null                  # scratch files agents cannot delete
  local br; br=$(git branch --show-current)
  if [ "$br" != main ]; then                                     # agent left us on a task branch
    if git switch -q main 2>/dev/null; then :; else git stash push -q -m "supervisor-$(date +%s)" 2>/dev/null; git switch -q main 2>/dev/null; fi
  fi
  git pull -q --ff-only 2>/dev/null
  for pr in $(gh pr list --json number,headRefName -q '.[]|select(.headRefName|startswith("task/"))|.number' 2>/dev/null); do
    gh pr update-branch "$pr" >/dev/null 2>&1                    # stale PR branches ("not up to date"); conflicts are reported below
  done
}

# 2. Preflight: a runnable task that declares files it needs ("requires": [paths]) must have them, otherwise we know BEFORE burning passes.
preflight() {
  local miss=""
  while IFS=$'\t' read -r id p; do [ -e "$p" ] || miss="$miss $id:$p"; done < <(jq -r '.tasks[]|select(.status=="todo" or .status=="blocked")|.id as $i|(.requires//[])[]|[$i,.]|@tsv' backlog/tasks.json 2>/dev/null)
  [ -n "$miss" ] && echo "tasks need files that do not exist:$miss"
}

# 3. Diagnose why the loop ended, from the last pass output.
diagnose() {
  local f t; f=$(ls -t logs/pass-*.log 2>/dev/null | head -1); t=$(grep -v '^ *✓\|^BOOK\|Permission deny rule' "$f" 2>/dev/null | head -60)
  local c; c=$(git diff --name-only --diff-filter=U 2>/dev/null | head -3 | tr '\n' ' ')
  [ -n "$c" ] && { echo "merge conflict in: $c"; return; }
  if printf '%s' "$t" | grep -qiE 'denied|refused|not allowed|permission'; then echo "permission wall: $(printf '%s' "$t" | grep -iE 'denied|refused|not allowed|permission' | head -1 | cut -c1-200)"; return; fi
  if printf '%s' "$t" | grep -qiE 'missing|not in the repo|does not exist|no such file|needs? (a |the )?(data|file|token)'; then echo "missing input: $(printf '%s' "$t" | grep -iE 'missing|not in the repo|does not exist|needs' | head -1 | cut -c1-200)"; return; fi
  if printf '%s' "$t" | grep -qiE 'CI|verify.*fail|failed'; then echo "CI/test failure: $(printf '%s' "$t" | grep -iE 'CI|fail' | head -1 | cut -c1-200)"; return; fi
  echo "unclassified: $(printf '%s' "$t" | head -1 | cut -c1-200)"
}

n=0; last_sig=""; same=0
while [ "$n" -lt "$MAX_RESTARTS" ]; do
  [ -f STOP ] && { log "STOP file, exiting"; exit 0; }
  heal
  left=$(jq '[.tasks[]|select(.status!="done" and .id!="T-000")]|length' backlog/tasks.json)
  [ "$left" -eq 0 ] && { log "all tasks done"; notify "All tasks done" "Open the briefing to try the build"; exit 0; }
  [ "$(jq -r .milestone_checkpoint backlog/tasks.json)" = true ] && { log "milestone checkpoint"; notify "Milestone ready" "Open docs/BRIEFING.md and try it"; exit 0; }
  pf=$(preflight); [ -n "$pf" ] && { echo "$pf" > "$NEEDS"; log "preflight: $pf"; notify "Needs lead" "$pf"; }
  n=$((n+1)); log "start $n ($left tasks left)"; rm -f "$NEEDS.tmp"
  MAX_PASSES=12 MAX_SECONDS=14400 scripts/milestone-loop.sh >> logs/loop-run.out 2>&1
  [ -f STOP ] && { log "STOP file, exiting"; exit 0; }
  why=$(diagnose); log "loop ended: $why"
  sig=$(printf '%s|%s' "$why" "$(jq -c '[.tasks[]|.status]' backlog/tasks.json | cksum)" | cksum)
  if [ "$sig" = "$last_sig" ]; then same=$((same+1)); else same=0; fi; last_sig=$sig
  if [ "$same" -ge 1 ]; then # same failure twice with no task progress: a human/lead must act; stop spinning
    echo "$why" > "$NEEDS"; log "same blocker twice, stopping"; notify "Build blocked" "$why"; exit 2
  fi
  sleep 20
done
log "restart limit reached"; echo "restart limit reached; last: $why" > "$NEEDS"; notify "Build paused" "restart limit reached"
