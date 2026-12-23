#!/usr/bin/env bash
# Single quality gate; CI runs the same thing.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -m json.tool backlog/tasks.json >/dev/null && echo "tasks.json valid"
# secret scan (basic patterns)
if grep -rIEn --exclude-dir=.git --exclude-dir=node_modules --exclude=verify.sh \
  '(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY)' . ; then
  echo "possible secret found"; exit 1; fi
echo "secret scan clean"
if [ -f package.json ]; then npm run -s lint --if-present; npm run -s typecheck --if-present; npm run -s test --if-present; fi
echo "verify OK"
