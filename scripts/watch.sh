#!/usr/bin/env bash
# Live status display, refreshes every 5 seconds. Ctrl-C to quit.
D="$(cd "$(dirname "$0")" && pwd)"
trap 'tput cnorm 2>/dev/null; echo; exit 0' INT TERM
tput civis 2>/dev/null
while true; do clear; "$D/status.sh"; sleep 5; done
