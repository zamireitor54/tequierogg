#!/usr/bin/env bash
# Reposo por vista y uso prolongado (misión P01). Uso: bash tests/perf/run-views.sh <etiqueta> <raiz>
LABEL="${1:-base}"; ROOT="${2:?indica la carpeta de la versión base (una copia temporal dentro de .artifacts/)}"
echo "### idle desktop";   node tests/perf/views.mjs --mode=idle --profile=desktop   --label="$LABEL" --root="$ROOT" 2>&1 | tail -16
echo "### idle phone_mid"; node tests/perf/views.mjs --mode=idle --profile=phone_mid --label="$LABEL" --root="$ROOT" 2>&1 | tail -16
echo "### soak desktop";   node tests/perf/views.mjs --mode=soak --profile=desktop --cycles=12 --label="$LABEL" --root="$ROOT" 2>&1 | tail -20
echo "### FIN"
