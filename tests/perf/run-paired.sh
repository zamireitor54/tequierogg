#!/usr/bin/env bash
# Pares base/nuevo CONSECUTIVOS (misma ventana de tiempo): minimizan el efecto de la carga cambiante del equipo. Espera a que acabe otra matriz si está en marcha.
BASE="${1:?indica la carpeta de la versión base (una copia temporal dentro de .artifacts/)}"
while pgrep -f "tests/perf/run-after.sh" >/dev/null 2>&1; do sleep 20; done
pair() { echo "### BASE $*"; node tests/perf/gallery-scroll.mjs --label=paired-base --root="$BASE" "$@" 2>&1 | grep -E "^==|^recorrido|^  trabajo|^equipo"; echo "### NUEVO $*"; node tests/perf/gallery-scroll.mjs --label=paired-new "$@" 2>&1 | grep -E "^==|^recorrido|^  trabajo|^equipo"; }
pair --n=3000 --v2=1 --transforms=ok --profile=desktop --maxMs=120000
pair --n=1000 --v2=1 --transforms=ok --profile=phone_mid --maxMs=60000
pair --n=200 --transforms=fail --profile=phone_mid
echo "### FIN"
