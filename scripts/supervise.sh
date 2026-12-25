#!/usr/bin/env bash
# Supervisor: keeps the milestone loop going through stalls we have actually seen, and tells a human only when it cannot self-heal.
# Start: nohup scripts/supervise.sh > logs/supervise.out 2>&1 &     Stop: touch STOP (also stops the loop)
# Safety: bounded (MAX_RESTARTS restarts AND MAX_TOTAL_SECONDS overall), one supervisor at a time, never touches the tree while a loop
# is running, never merges, never edits protected files, never widens permissions, per-run loop limits stay at the loop's defaults.
# After "verify failed after pass" it commits WIP on the task branch and retries up to twice (the next pass fixes the half-done task); a third failure in a row stops and tells the lead.
ROOT="${GG_ROOT:-$HOME/gambit-grounds}"; cd "$ROOT" || exit 1; mkdir -p logs
export GH_CONFIG_DIR="${GH_CONFIG_DIR:-$HOME/.config/gh-personal}"
MAX_RESTARTS="${MAX_RESTARTS:-4}"; MAX_TOTAL_SECONDS="${MAX_TOTAL_SECONDS:-21600}"
NEEDS=logs/needs-lead.txt; PIDF=logs/supervise.pid; LOOPLOCK=logs/loop.lock
if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF" 2>/dev/null)" 2>/dev/null; then echo "supervisor already running"; exit 0; fi
echo $$ > "$PIDF"; trap 'rm -f "$PIDF"' EXIT
notify() { # argv-passed and sanitised, same as notify.sh
  local sub msg; sub=$(printf '%s' "$1" | tr -cd '[:print:]' | cut -c1-80); msg=$(printf '%s' "$2" | tr -cd '[:print:]' | cut -c1-160)
  osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title "Gambit Grounds" subtitle (item 1 of argv) sound name "Basso"' -e 'end run' -- "$sub" "$msg" >/dev/null 2>&1; }
log() { echo "supervisor $(date +%T): $*" | tee -a logs/runs.log; }
loop_running() { [ -e "$LOOPLOCK" ] && kill -0 "$(cat "$LOOPLOCK" 2>/dev/null)" 2>/dev/null; }

# 1. Self-heal what we have seen before. Only runs while NO loop is running (callers check). Nothing is deleted without a record.
heal() {
  local shots; shots=$(git status --porcelain docs/screenshots 2>/dev/null | wc -l | tr -d ' ')
  [ "$shots" != 0 ] && { log "discarding $shots regenerated screenshot change(s) (e2e rewrites them)"; git restore docs/screenshots 2>/dev/null; }
  rm -f .tmp-pr*.md .tmp-review*.md 2>/dev/null                       # scratch files agents cannot delete
  if [ "$(git branch --show-current)" != main ]; then
    if ! git switch -q main 2>/dev/null; then                           # dirty tree blocks the switch: keep the work in a named stash, never drop it
      git stash push -u -q -m "supervisor-$(date +%s)" 2>/dev/null && log "stashed uncommitted work: $(git stash list | head -1)" && echo "$(date +%F_%T) $(git stash list | head -1)" >> logs/supervisor-stashes.txt
      git switch -q main 2>/dev/null
    fi
  fi
  git pull -q --ff-only 2>/dev/null
}

# 2. Preflight: a todo/in_progress/blocked task that declares "requires": [paths] needs those files to exist.
preflight() {
  local miss=""
  while IFS=$'\t' read -r id p; do [ -e "$p" ] || miss="$miss $id:$p"; done < <(jq -r '.tasks[]|select(.status!="done")|.id as $i|(.requires//[])[]|[$i,.]|@tsv' backlog/tasks.json 2>/dev/null)
  [ -n "$miss" ] && echo "tasks need files that do not exist:$miss"
}

# 3. Why did the loop end? Category word first (stable, used for the repeat check), detail after.
diagnose() {
  local stop f t c; stop=$(tail -n +"${MARK:-1}" logs/loop-run.out 2>/dev/null | grep -E '^(STOP file|no active milestone|checkpoint reached|pass limit|time limit|two failed passes|verify failed)' | tail -1)
  f=$(ls -t logs/pass-*.log 2>/dev/null | head -1); t=$(grep -v '^ *✓\|^BOOK\|Permission deny rule' "$f" 2>/dev/null | tail -40)
  case "$stop" in
    "verify failed"*) echo "verify-failed|verify failed after a pass; needs investigation"; return;;
    "no active milestone"*) echo "no-milestone|no active milestone"; return;;
    "checkpoint"*) echo "checkpoint|$stop"; return;;
  esac
  c=$(git diff --name-only --diff-filter=U 2>/dev/null | head -3 | tr '\n' ' ')
  [ -n "$c" ] && { echo "conflict|merge conflict in: $c"; return; }
  local d; d=$(printf '%s' "$t" | grep -iE '\b(denied|refused|not allowed)\b' | head -1 | cut -c1-200); [ -n "$d" ] && { echo "permission|$d"; return; }
  d=$(printf '%s' "$t" | grep -iE '(is|are) missing|not in the repo|does not exist|no such file|needs? (a |the )?(data|file|token)' | head -1 | cut -c1-200); [ -n "$d" ] && { echo "missing-input|$d"; return; }
  d=$(printf '%s' "$t" | grep -E '\bCI\b|verify.*(fail|failed)|tests? fail' | head -1 | cut -c1-200); [ -n "$d" ] && { echo "ci|$d"; return; }
  echo "unclassified|${stop:-$(printf '%s' "$t" | head -1 | cut -c1-200)}"
}

start=$(date +%s); n=0; vf=0; last_sig=""
while [ "$n" -lt "$MAX_RESTARTS" ]; do
  [ -f STOP ] && { log "STOP file, exiting"; exit 0; }
  [ $(( $(date +%s) - start + 7500 )) -ge "$MAX_TOTAL_SECONDS" ] && { log "total time limit (a run needs up to 2h, so no new run starts within 2h05 of the cap)"; echo "supervisor total time limit reached" > "$NEEDS"; notify "Build paused" "total time limit; restart the supervisor to continue"; exit 0; }
  if loop_running; then log "a loop is already running; waiting"; sleep 60; continue; fi
  jq empty backlog/tasks.json 2>/dev/null || { echo "backlog/tasks.json is not valid JSON" > "$NEEDS"; log "invalid tasks.json"; notify "Needs lead" "tasks.json invalid"; exit 2; }
  heal
  am=$(jq -r '.active_milestone // empty' backlog/tasks.json)
  [ -z "$am" ] && { log "no active milestone"; exit 0; }
  [ "$(jq -r .milestone_checkpoint backlog/tasks.json)" = true ] && { log "milestone checkpoint"; notify "Milestone ready" "Open docs/BRIEFING.md and try it"; exit 0; }
  left=$(jq --arg m "$am" '[.tasks[]|select(.milestone==$m and (.status=="todo" or .status=="in_progress"))]|length' backlog/tasks.json)
  blocked=$(jq --arg m "$am" '[.tasks[]|select(.milestone==$m and .status=="blocked")]|length' backlog/tasks.json)
  total=$(jq --arg m "$am" '[.tasks[]|select(.milestone==$m)]|length' backlog/tasks.json)
  if [ "$left" -eq 0 ] && [ "$total" -gt 0 ]; then
    if [ "$blocked" -gt 0 ]; then echo "$blocked task(s) blocked in $am and nothing runnable" > "$NEEDS"; notify "Build blocked" "$blocked tasks blocked, nothing runnable"; else log "all $am tasks done"; notify "All tasks done" "Open the briefing to try the build"; fi
    exit 0
  fi
  pf=$(preflight); if [ -n "$pf" ]; then echo "$pf" > "$NEEDS"; log "preflight: $pf"; notify "Needs lead" "$pf"; else rm -f "$NEEDS"; fi
  n=$((n+1)); log "start $n ($left runnable tasks left in $am)"
  MARK=$(( $(wc -l < logs/loop-run.out 2>/dev/null || echo 0) + 1 )); touch logs/loop-run.out
  scripts/milestone-loop.sh >> logs/loop-run.out 2>&1
  [ -f STOP ] && { log "STOP file, exiting"; exit 0; }
  d=$(diagnose); cat="${d%%|*}"; log "loop ended: $d"
  case "$cat" in
    checkpoint) log "milestone checkpoint reached"; notify "Milestone ready" "Open docs/BRIEFING.md and try it"; exit 0;;
    no-milestone) echo "$d" > "$NEEDS"; notify "Build stopped" "${d#*|}"; exit 2;;
    verify-failed)
      # A pass that ends mid-task leaves half-written code that fails verify. Keep the work in a WIP commit on its
      # branch (never stash it away) and let the next pass finish it. Two failures in a row => needs the lead.
      vf=$((vf+1))
      if [ "$vf" -ge 3 ]; then echo "$d (3 passes in a row)" > "$NEEDS"; log "verify failed 3 runs in a row, stopping"; notify "Build stopped" "verify keeps failing"; exit 2; fi
      br=$(git branch --show-current)
      case "$br" in task/*) if [ -n "$(git status --porcelain -- . ':!docs/screenshots')" ]; then git add -A -- . ':!docs/screenshots' ':!.tmp-*' ':!*.pem' ':!*.key' ':!*credential*' ':!*secret*' ':!*id_rsa*' ':!*id_ed25519*' && { git diff --cached | grep -Eq 'ghp_|sk-ant-|AKIA|PRIVATE KEY' && { git reset -q; log 'secret-like text in WIP, not committed'; false; } || true; } && git commit -qm "WIP: supervisor checkpoint, verify failing ($br)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>" && log "committed WIP on $br"; fi;; esac
      log "verify failed after a pass; retry $vf of 2"; sleep 20; continue;;
  esac
  vf=0
  sig=$(printf '%s|%s' "$cat" "$(jq -c '[.tasks[]|.status]' backlog/tasks.json | cksum)" | cksum)
  if [ "$sig" = "$last_sig" ]; then echo "$d" > "$NEEDS"; log "same blocker twice with no task progress, stopping"; notify "Build blocked" "${d#*|}"; exit 2; fi
  last_sig=$sig; sleep 20
done
log "restart limit reached"; echo "restart limit reached; last: $d" > "$NEEDS"; notify "Build paused" "restart limit reached"
