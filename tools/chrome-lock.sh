#!/bin/bash
# Serializa todo lo que abre Chrome (pruebas e2e, capturas, laboratorio de rendimiento) entre agentes y sesiones que trabajan a la vez:
# abrir varios Chrome en paralelo agota la memoria del equipo y produce falsos fallos de tiempo.
#
# Uso:   bash tools/chrome-lock.sh node tests/e2e/gallery.mjs
# Carpeta del candado: $ZAMGE_SHARED_CHROME_LOCK (si dos sesiones deben compartirlo) o, por defecto, <tmp>/zamge-chrome.lockdir.
# `mkdir` es atómico; espera hasta 25 min y retira un candado huérfano (> 20 min sin tocarse).
LOCK="${ZAMGE_SHARED_CHROME_LOCK:-${TMPDIR:-/tmp}/zamge-chrome.lockdir}"
waited=0
until mkdir "$LOCK" 2>/dev/null; do
  if [ -d "$LOCK" ] && [ -n "$(find "$LOCK" -maxdepth 0 -mmin +20 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null; fi
  sleep 3; waited=$((waited + 3))
  [ $waited -gt 1500 ] && { echo "chrome-lock: espera excesiva (25 min)"; exit 99; }
done
trap 'rmdir "$LOCK" 2>/dev/null' EXIT INT TERM
"$@"
