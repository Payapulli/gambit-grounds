#!/usr/bin/env bash
# Live status display, refreshes every 5 seconds. Ctrl-C to quit.
D="$(cd "$(dirname "$0")" && pwd)"
while true; do clear; "$D/status.sh"; sleep 5; done
