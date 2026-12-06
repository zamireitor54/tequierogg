#!/usr/bin/env python3
"""Genera fotos de PRUEBA realistas para el laboratorio de rendimiento (tests/perf).

Qué hace
  · Parte de las fotos que ya son públicas en el repositorio (img/img N.jpg, ≤ 1600 px) y fabrica «originales de teléfono»:
    lado largo 4032 px (12 MP), grano de sensor y JPEG de calidad alta, hasta pesar varios MB como una foto real de móvil.
  · Para cada una genera los derivados que usaría la arquitectura fotográfica propuesta: anchos 96/240/480/960/1440 en WebP,
    y (para el estudio de formatos) AVIF y JPEG optimizado en 480 y 1440.
  · Escribe un manifest.json con dimensiones, bytes y tiempos de codificación.

Seguridad: SOLO escribe en .artifacts/cache/perf-fixtures/ (ignorada por git). Nunca toca Storage ni datos reales, nunca modifica
los archivos de img/ (solo los lee). No usa red.

Uso:  python tools/perf/make-fixtures.py [--force]
"""
import glob
import json
import os
import sys
import time

import numpy as np
from PIL import Image, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
SRC = os.path.join(ROOT, 'img')
OUT = os.path.join(ROOT, '.artifacts', 'cache', 'perf-fixtures')
LONG = 4032                       # lado largo de un original de móvil de 12 MP
WIDTHS = [96, 240, 480, 960, 1440]
GRAIN = 6.0                       # desviación típica del ruido (grano de sensor)


def phone_original(src_path, seed):
    im = Image.open(src_path).convert('RGB')
    w, h = im.size
    k = LONG / max(w, h)
    size = (round(w * k), round(h * k))
    big = im.resize(size, Image.LANCZOS)
    rng = np.random.default_rng(seed)
    arr = np.asarray(big, dtype=np.int16)
    # Grano por luminancia (más visible en medios tonos) + microtextura de alta frecuencia: se comprime como una foto real.
    luma = rng.normal(0, GRAIN, size=(size[1], size[0], 1)).astype(np.int16)
    chroma = rng.normal(0, GRAIN / 3, size=(size[1], size[0], 3)).astype(np.int16)
    out = np.clip(arr + luma + chroma, 0, 255).astype(np.uint8)
    return Image.fromarray(out, 'RGB')


def resized(im, width):
    w, h = im.size
    if width >= w:
        return im
    return im.resize((width, max(1, round(h * width / w))), Image.LANCZOS)


def timed(fn):
    t0 = time.perf_counter()
    fn()
    return round((time.perf_counter() - t0) * 1000)


def main():
    force = '--force' in sys.argv
    os.makedirs(OUT, exist_ok=True)
    manifest_path = os.path.join(OUT, 'manifest.json')
    if os.path.exists(manifest_path) and not force:
        print('Ya existen (usa --force para regenerar):', manifest_path)
        return
    sources = sorted(glob.glob(os.path.join(SRC, 'img *.jpg')), key=lambda p: int(''.join(c for c in os.path.basename(p) if c.isdigit()) or 0))
    manifest = {'long': LONG, 'widths': WIDTHS, 'items': []}
    for n, path in enumerate(sources):
        base = f'pf{n:02d}'
        orig = phone_original(path, seed=1000 + n)
        files = {}
        enc = {}
        p_orig = os.path.join(OUT, f'{base}.jpg')
        enc['orig_jpeg_ms'] = timed(lambda: orig.save(p_orig, 'JPEG', quality=90, subsampling='4:2:0'))
        files['orig'] = {'file': f'{base}.jpg', 'w': orig.size[0], 'h': orig.size[1], 'bytes': os.path.getsize(p_orig), 'type': 'image/jpeg'}
        for width in WIDTHS:
            small = resized(orig, width)
            f = f'{base}-w{width}.webp'
            enc[f'webp{width}_ms'] = timed(lambda: small.save(os.path.join(OUT, f), 'WEBP', quality=72, method=4))
            files[f'webp{width}'] = {'file': f, 'w': small.size[0], 'h': small.size[1], 'bytes': os.path.getsize(os.path.join(OUT, f)), 'type': 'image/webp'}
        for width in (480, 1440):
            small = resized(orig, width)
            f = f'{base}-w{width}.avif'
            enc[f'avif{width}_ms'] = timed(lambda: small.save(os.path.join(OUT, f), 'AVIF', quality=50, speed=6))
            files[f'avif{width}'] = {'file': f, 'w': small.size[0], 'h': small.size[1], 'bytes': os.path.getsize(os.path.join(OUT, f)), 'type': 'image/avif'}
            f = f'{base}-w{width}.jpg'
            enc[f'jpeg{width}_ms'] = timed(lambda: small.save(os.path.join(OUT, f), 'JPEG', quality=75, optimize=True, progressive=True, subsampling='4:2:0'))
            files[f'jpeg{width}'] = {'file': f, 'w': small.size[0], 'h': small.size[1], 'bytes': os.path.getsize(os.path.join(OUT, f)), 'type': 'image/jpeg'}
        manifest['items'].append({'id': n, 'base': base, 'source': os.path.basename(path), 'ratio': round(orig.size[0] / orig.size[1], 4), 'files': files, 'encode': enc})
        o = files['orig']
        print(f"{base} {o['w']}x{o['h']} orig {o['bytes'] / 1048576:.2f} MB | w480 webp {files['webp480']['bytes'] / 1024:.0f} KB avif {files['avif480']['bytes'] / 1024:.0f} KB jpeg {files['jpeg480']['bytes'] / 1024:.0f} KB | w1440 webp {files['webp1440']['bytes'] / 1024:.0f} KB")
    with open(manifest_path, 'w', encoding='utf-8') as fh:
        json.dump(manifest, fh, indent=1)
    tot = sum(i['files']['orig']['bytes'] for i in manifest['items'])
    print(f"\n{len(manifest['items'])} originales, media {tot / len(manifest['items']) / 1048576:.2f} MB. Manifest: {manifest_path}")


if __name__ == '__main__':
    main()
