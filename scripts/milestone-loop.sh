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
# Merge task PRs that are mechanically ready. For ONE snapshot of a PR (its head commit $sha) we require:
#  - every task newly "done" vs origin/main has reviewer APPROVE, a recorded review.sha, and non-empty evidence (and the branch's own task is among them)
#  - each review.sha is an ancestor of $sha and only backlog/tasks.json or docs/ changed since (no unreviewed code)
#  - all status checks on that PR are SUCCESS
# Then a regular merge (never squash/--admin/--auto) pinned to $sha. Prints: merged | pending (CI not finished) | notready
try_merge() {
  local n="$1" info sha br id tf mf shas rs own bad out ci
  info=$(gh pr view "$n" --json headRefOid,headRefName,baseRefName,statusCheckRollup </dev/null 2>>logs/merge.err) || { echo notready; return; }
  sha=$(jq -r .headRefOid <<<"$info"); br=$(jq -r .headRefName <<<"$info")
  [ "$(jq -r .baseRefName <<<"$info")" = main ] || { echo "PR #$n skipped: base is not main" >>logs/runs.log; echo notready; return; }
  id=$(grep -oE '^task/T-[0-9]+' <<<"$br" | sed 's#task/##'); [ -n "$id" ] || { echo notready; return; }
  git fetch -q origin "$br" main </dev/null 2>>logs/merge.err || { echo notready; return; }
  git cat-file -e "$sha^{commit}" 2>>logs/merge.err || { echo notready; return; }
  tf=$(mktemp); mf=$(mktemp)
  git show "$sha:backlog/tasks.json" >"$tf" 2>>logs/merge.err; git show origin/main:backlog/tasks.json >"$mf" 2>>logs/merge.err
  shas=$(jq -rn --slurpfile b "$tf" --slurpfile m "$mf" --arg id "$id" '
    ($m[0].tasks | map(select(.status=="done") | .id)) as $md
    | [$b[0].tasks[] | select(.status=="done" and (([.id] | inside($md)) | not))] as $new
    | if (($new | map(.id)) | index($id)) == null then "no-new"
      elif ([$new[] | select((.review.verdict // "") != "APPROVE" or ((.evidence // []) | length) == 0 or (.review.sha // "") == "")] | length) > 0 then "unreviewed"
      else ($new | map(.review.sha) | unique | join(",")) end' 2>>logs/merge.err)
  rm -f "$tf" "$mf"
  case "$shas" in ""|no-new|unreviewed) echo notready; return;; esac
  for rs in ${shas//,/ }; do
    git merge-base --is-ancestor "$rs" "$sha" 2>>logs/merge.err || { echo notready; return; }
    # only the PR's own files matter (a branch updated from main also contains main's changes). Fail closed on any git error;
    # NUL-separated paths + literal pathspecs so spaces, unicode and glob characters in filenames cannot slip through.
    own=$(mktemp); bad=""
    git diff -z --no-renames --name-only "origin/main...$sha" >"$own" 2>>logs/merge.err || bad="could not list PR files"
    if [ -z "$bad" ]; then
      while IFS= read -r -d '' f; do
        case "$f" in backlog/tasks.json|docs/*) continue;; esac
        git --literal-pathspecs diff --quiet "$rs" "$sha" -- "$f" 2>>logs/merge.err || { bad="$f changed after review"; break; }
      done <"$own"
    fi
    rm -f "$own"
    [ -z "$bad" ] || { echo "PR #$n not ready: $bad" >>logs/runs.log; echo notready; return; }
  done
  ci=$(jq -r '[.statusCheckRollup[]? | (.conclusion // "PENDING")] | if length==0 then "pending" elif all(.=="SUCCESS") then "green" elif any(.=="FAILURE" or .=="CANCELLED" or .=="TIMED_OUT") then "red" else "pending" end' <<<"$info")
  [ "$ci" = green ] || { [ "$ci" = pending ] && echo pending || echo notready; return; }
  if [ -n "${DRY_RUN:-}" ]; then echo "would merge PR #$n ($br @ $sha)" >&2; echo merged; return; fi
  out=$(gh pr merge "$n" --merge --match-head-commit "$sha" </dev/null 2>&1)
  if [ $? -eq 0 ]; then echo "merged PR #$n ($br @ ${sha:0:8})" >>logs/runs.log; echo merged
  elif grep -qi 'not up to date' <<<"$out"; then
    if gh pr update-branch "$n" </dev/null >>logs/merge.err 2>&1; then echo "PR #$n: updated branch from main, waiting for CI" >>logs/runs.log; echo pending
    else echo "PR #$n: update-branch failed (conflict?), needs the TPM to resolve; see logs/merge.err" >>logs/runs.log; echo notready; fi
  else echo "merge of PR #$n failed: ${out:0:160}" >>logs/runs.log; echo "$out" >>logs/merge.err; echo notready; fi
}
# Try every open task/* PR; wait up to $1 seconds for CI to finish on otherwise-ready PRs.
merge_ready() {
  local wait_total="${1:-0}" waited=0 pending n st
  mkdir -p logs
  while :; do
    pending=0
    for n in $(gh pr list --state open --json number,headRefName -q '.[] | select(.headRefName|startswith("task/")) | .number' </dev/null 2>>logs/merge.err); do
      st=$(try_merge "$n"); [ "$st" = pending ] && pending=1
    done
    { [ "$pending" = 1 ] && [ "$waited" -lt "$wait_total" ]; } || break
    sleep 15; waited=$((waited+15))
  done
}

merge_ready 0   # pick up anything approved before this run started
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
  merge_ready 240
  scripts/verify.sh >>"$log" 2>&1 || { echo "verify failed after pass; halting"; break; }
done
merge_ready 240   # last chance for the final PR
echo "loop ended after $pass passes"
