#!/usr/bin/env bash
# Universo en régimen estable (12 s de asentamiento), base y nuevo CONSECUTIVOS, escritorio y móvil.
BASE="${1:-tests/e2e/.out/perf/base-43b67df}"
V=tests/e2e/.out/perf/variants-control2.json
for prof in desktop phone_mid; do
  echo "### BASE $prof"; node tests/perf/universe-ab.mjs --label=pair-base --root="$BASE" --profile=$prof --variants=$V --settle=12000 --frames --ms=10000 2>&1 | grep -E "^control"
  echo "### NUEVO $prof"; node tests/perf/universe-ab.mjs --label=pair-new --profile=$prof --variants=$V --settle=12000 --frames --ms=10000 2>&1 | grep -E "^control"
done
echo "### FIN"
