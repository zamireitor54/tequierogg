#!/usr/bin/env bash
# Suites e2e relacionadas con rendimiento, UNA a una y con el candado compartido de Chrome (ZAMGE_SHARED_CHROME_LOCK + chrome-lock.sh del otro equipo si existe).
LOCKSH="${ZAMGE_CHROME_LOCK_SH:-}"
run() { echo "### $*"; if [ -n "$LOCKSH" ]; then bash "$LOCKSH" node "$@" 2>&1 | tail -6; else node "$@" 2>&1 | tail -6; fi; }
for t in "$@"; do run "tests/e2e/$t"; done
echo "### FIN"
