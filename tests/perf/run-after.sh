#!/usr/bin/env bash
# Mediciones «después» comparables con la línea base (misma máquina, mismos escenarios). Uso: bash tests/perf/run-after.sh <etiqueta> [raiz-base]
LABEL="${1:-p01}"; BASE="${2:?indica la carpeta de la versión base (una copia temporal dentro de .artifacts/)}"
run() { echo "### $*"; node "$@" 2>&1 | grep -vE "^\s+at |^$" | tail -12; }
run tests/perf/gallery-scroll.mjs --label="$LABEL" --n=3000 --v2=1 --transforms=ok --profile=desktop --maxMs=120000
run tests/perf/gallery-scroll.mjs --label="$LABEL" --n=1000 --v2=1 --transforms=ok --profile=desktop
run tests/perf/gallery-scroll.mjs --label="$LABEL" --n=1000 --v2=1 --transforms=ok --profile=phone_mid --maxMs=120000
run tests/perf/gallery-scroll.mjs --label="$LABEL" --n=200 --transforms=fail --profile=phone_mid
run tests/perf/views.mjs --mode=idle --profile=desktop --label="$LABEL"
run tests/perf/views.mjs --mode=idle --profile=phone_mid --label="$LABEL"
run tests/perf/viewer-nav.mjs --label=base --root="$BASE" --profile=phone_mid --mix=real --transforms=ok
run tests/perf/viewer-nav.mjs --label="$LABEL" --profile=phone_mid --mix=real --transforms=ok
echo "### FIN"
