#!/usr/bin/env bash
# Matriz de línea base de Recuerdos (misión P01). Secuencial: un Chrome a la vez. Uso: bash tests/perf/run-baseline.sh <etiqueta> <raiz>
LABEL="${1:-base}"; ROOT="${2:?indica la carpeta de la versión base (una copia temporal dentro de .artifacts/)}"
run() { echo "### $*"; node tests/perf/gallery-scroll.mjs --label="$LABEL" --root="$ROOT" "$@" 2>&1 | tail -9; }
run --n=54   --transforms=fail --profile=desktop
run --n=200  --transforms=fail --profile=desktop
run --n=200  --transforms=fail --profile=phone_mid
run --n=500  --transforms=fail --profile=desktop --maxMs=80000
run --n=200  --transforms=ok   --profile=desktop --v2=0
run --n=1000 --transforms=ok   --profile=desktop --v2=1
run --n=3000 --transforms=ok   --profile=desktop --v2=1 --maxMs=120000
run --n=1000 --transforms=ok   --profile=phone_mid --v2=1 --maxMs=120000
echo "### FIN"
