#!/usr/bin/env python3
"""Keyframe diff harness, step 3: compare out/ref/<id>.png (the video) with out/cur/<id>.png (the build).
Writes out/sheets/<id>.png (video | build | difference), out/report.json and out/report.md.

Three numbers per frame, each for the whole page and for three regions (sidebar 0-248, top bar 0-68, page area):
  layout   how closely the light and dark areas sit (frames shrunk to 90x56 blocks, so text content does not count, only where things are)
  edges    share of the video's edges (cards, pills, rules) that have a build edge within 3 px, and the reverse; the score is the lower of the two
  pixels   plain mean absolute difference, kept because it is what a person's eye sums up
All are 0-100, higher is closer."""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.environ.get('OUT', os.path.join(HERE, 'out'))
KF = json.load(open(os.path.join(HERE, 'keyframes.json')))
want = sys.argv[1:]
def load(p): return np.asarray(Image.open(p).convert('RGB').resize((1440, 900)), dtype=np.float32)
def lum(a): return a @ np.array([.299, .587, .114], dtype=np.float32)
def blocks(g, bw, bh):
    h, w = g.shape; return g[:h // bh * bh, :w // bw * bw].reshape(h // bh, bh, w // bw, bw).mean(axis=(1, 3))
def edges(g):
    gx = np.abs(np.diff(g, axis=1, prepend=g[:, :1])); gy = np.abs(np.diff(g, axis=0, prepend=g[:1, :])); return np.maximum(gx, gy) > 14
def dilate(m, r):
    from numpy.lib.stride_tricks import sliding_window_view as sw
    p = np.pad(m, r); return sw(p, (2 * r + 1, 2 * r + 1)).max(axis=(2, 3))
def score(a, b, box):
    x0, y0, x1, y1 = box; ga, gb = lum(a)[y0:y1, x0:x1], lum(b)[y0:y1, x0:x1]
    lay = 100 - min(100, np.abs(blocks(ga, 16, 16) - blocks(gb, 16, 16)).mean() / 255 * 100 * 6)
    ea, eb = edges(ga), edges(gb); da, db = dilate(ea, 3), dilate(eb, 3)
    ra = (ea & db).sum() / max(1, ea.sum()); rb = (eb & da).sum() / max(1, eb.sum()); edg = 100 * min(ra, rb)
    pix = 100 - np.abs(ga - gb).mean() / 255 * 100 * 4
    return [round(float(max(0, v)), 1) for v in (lay, edg, pix)]
REG = {'page': (0, 0, 1440, 900), 'sidebar': (0, 0, 248, 900), 'topbar': (248, 0, 1440, 68), 'content': (248, 68, 1440, 900)}
os.makedirs(os.path.join(OUT, 'sheets'), exist_ok=True); rep = {}
for f in KF['frames']:
    if want and f['id'] not in want: continue
    rp, cp = os.path.join(OUT, 'ref', f['id'] + '.png'), os.path.join(OUT, 'cur', f['id'] + '.png')
    if not (os.path.exists(rp) and os.path.exists(cp)): continue
    a, b = load(rp), load(cp); rep[f['id']] = {k: dict(zip(('layout', 'edges', 'pixels'), score(a, b, box))) for k, box in REG.items()}
    d = np.abs(lum(a) - lum(b)); heat = np.zeros((900, 1440, 3), np.uint8); v = np.clip(d * 3, 0, 255).astype(np.uint8)
    heat[..., 0] = v; heat[..., 1] = (v * .45).astype(np.uint8); heat[..., 2] = (v * .1).astype(np.uint8)
    sheet = Image.new('RGB', (1440 * 3 // 2 + 8, 900 // 2 + 0), (30, 30, 30)); w, h = 720, 450
    for i, im in enumerate((Image.fromarray(a.astype(np.uint8)), Image.fromarray(b.astype(np.uint8)), Image.fromarray(heat))): sheet.paste(im.resize((w, h), Image.LANCZOS), (i * (w + 4), 0))
    sheet.save(os.path.join(OUT, 'sheets', f['id'] + '.png'))
json.dump(rep, open(os.path.join(OUT, 'report.json'), 'w'), indent=1)
lines = ['| frame | page layout | page edges | page pixels | sidebar edges | top bar edges | content edges |', '|---|---|---|---|---|---|---|']
PUB = {f['id'] for f in KF['frames'] if f.get('public')}  # no sidebar or top bar to score on a public page
for k, r in rep.items(): lines.append('| %s | %s | %s | %s | %s | %s | %s |' % ((k, r['page']['layout'], r['page']['edges'], r['page']['pixels']) + (('-', '-', '-') if k in PUB else (r['sidebar']['edges'], r['topbar']['edges'], r['content']['edges']))))
open(os.path.join(OUT, 'report.md'), 'w').write('\n'.join(lines) + '\n'); print('\n'.join(lines))
