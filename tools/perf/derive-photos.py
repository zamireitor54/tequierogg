#!/usr/bin/env python3
"""Derivados locales de fotos para ZAMGE (misión P01): alternativa SIN servicios de pago a las transformaciones de Supabase.

Qué hace
  Lee una carpeta de ORIGINALES (copias locales) y escribe en otra carpeta los derivados WebP por escalones (96/240/480/960/1440 px de ancho,
  nunca ampliando), con la orientación EXIF aplicada y metadatos GPS/EXIF eliminados. Genera un manifest.json con dimensiones y bytes y la lista
  de rutas de Storage que habría que CREAR (solo objetos nuevos, nunca sobrescribir ni borrar originales).

Qué NO hace (a propósito)
  · No modifica, mueve ni borra ningún original. · No sube nada ni conoce credenciales de Storage: SOLO escribe en la carpeta de salida local.
  · El modo por defecto es --dry-run: calcula y muestra el plan (cuántos derivados, bytes estimados) sin escribir archivos.
  · La subida real a Supabase NO existe en esta herramienta: requiere autorización explícita y se haría aparte (docs/photo-architecture.md §6).

Convención de nombres (histórica, sin cambio de base de datos):  <carpeta>/<nombre>.<ext>  →  <carpeta>/<nombre>-w<ancho>.webp
(las fotos v2 de 2.0 ya usan v2-<id>-480.webp y v2-<id>-1440.webp: se respetan tal cual.)

Uso:
  python tools/perf/derive-photos.py --in <carpeta-originales> --out <carpeta-derivados> [--widths 96,240,480,960,1440] [--quality 72] [--write]
"""
import argparse
import json
import os
import sys
import time

from PIL import Image, ImageOps

EXT = {'.jpg', '.jpeg', '.png', '.webp'}
DEFAULT_WIDTHS = [96, 240, 480, 960, 1440]


def derive_one(path, widths, quality, write, out_dir, rel):
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)          # orientación aplicada: el derivado no depende del EXIF
        if im.mode not in ('RGB', 'RGBA'):
            im = im.convert('RGB')
        w0, h0 = im.size
        base = os.path.splitext(rel)[0]
        items = []
        for w in widths:
            if w >= w0 and items:                    # nunca se amplía; si el original es menor que el escalón, basta con el más pequeño ≥ original
                break
            tw = min(w, w0)
            th = max(1, round(h0 * tw / w0))
            name = f'{base}-w{w}.webp'.replace('\\', '/')
            item = {'width': tw, 'height': th, 'path': name}
            if write:
                dest = os.path.join(out_dir, name)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                small = im.resize((tw, th), Image.LANCZOS) if tw < w0 else im
                small.save(dest, 'WEBP', quality=quality, method=4)      # sin exif ni gps: Pillow no los copia salvo que se pida
                item['bytes'] = os.path.getsize(dest)
            items.append(item)
        return {'source': rel.replace('\\', '/'), 'originalBytes': os.path.getsize(path), 'width': w0, 'height': h0, 'derivatives': items}


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')   # consolas de Windows en cp1252
    except Exception:
        pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--in', dest='src', required=True)
    ap.add_argument('--out', dest='out', required=True)
    ap.add_argument('--widths', default=','.join(map(str, DEFAULT_WIDTHS)))
    ap.add_argument('--quality', type=int, default=72)
    ap.add_argument('--write', action='store_true', help='escribe los derivados en --out (sin esto solo planifica)')
    a = ap.parse_args()
    widths = sorted({int(x) for x in a.widths.split(',') if x.strip()})
    src, out = os.path.abspath(a.src), os.path.abspath(a.out)
    if out == src or out.startswith(src + os.sep) or src.startswith(out + os.sep):
        sys.exit('La carpeta de salida no puede estar dentro de la de originales (ni al revés): los originales no se tocan.')
    files = []
    for root, _, names in os.walk(src):
        for n in sorted(names):
            if os.path.splitext(n)[1].lower() in EXT:
                files.append(os.path.join(root, n))
    t0 = time.time()
    results, skipped = [], []
    for f in files:
        try:
            results.append(derive_one(f, widths, a.quality, a.write, out, os.path.relpath(f, src)))
        except Exception as e:          # imagen ilegible: se informa y se sigue
            skipped.append({'source': os.path.relpath(f, src).replace('\\', '/'), 'error': str(e)[:120]})
    n_der = sum(len(r['derivatives']) for r in results)
    orig = sum(r['originalBytes'] for r in results)
    est = sum(d.get('bytes', 0) for r in results for d in r['derivatives'])
    manifest = {'mode': 'write' if a.write else 'dry-run', 'widths': widths, 'quality': a.quality, 'photos': len(results), 'derivatives': n_der,
                'originalMB': round(orig / 1048576, 2), 'derivedMB': round(est / 1048576, 2) if a.write else None, 'skipped': skipped, 'items': results,
                'storageObjectsToCreate': [d['path'] for r in results for d in r['derivatives']]}
    print(f"{manifest['mode']}: {len(results)} fotos -> {n_der} derivados; originales {manifest['originalMB']} MB"
          + (f", derivados {manifest['derivedMB']} MB ({100 * est / max(1, orig):.1f} % del original)" if a.write else '')
          + f"; omitidas {len(skipped)}; {time.time() - t0:.1f} s")
    if a.write:
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, 'manifest.json'), 'w', encoding='utf-8') as fh:
            json.dump(manifest, fh, indent=1, ensure_ascii=False)
        print('manifest:', os.path.join(out, 'manifest.json'))



if __name__ == '__main__':
    main()
