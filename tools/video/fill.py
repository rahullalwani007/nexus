"""Fills the frames the browser skipped, so motion stays even at 60 fps.
   The browser draws about three frames in four on this kind of machine; a skipped frame would show the previous picture twice and the motion would catch.
   Frames the browser sent again unchanged are set aside first. For every tick of the output clock that falls between two changed frames shot less than 105 ms apart, this writes the picture half way between them (a time-weighted blend of
   the two neighbours). Long holds (a page standing still) are left alone, so nothing ever fades across a pause. Pictures marked k (a stepped scroll, already one per tick) are never blended.
   Usage: python3 tools/video/fill.py <frames.json> <out-dir> <fps>       Writes <out-dir>/list.txt for ffmpeg's concat demuxer. Needs Pillow and numpy. """
import json, os, sys
from multiprocessing import Pool
import numpy as np
from PIL import Image

meta = json.load(open(sys.argv[1])); out = os.path.abspath(sys.argv[2]); fps = int(sys.argv[3]); os.makedirs(out, exist_ok=True)
allfr = meta['frames']; tick = 1.0 / fps; t0 = allfr[0]['t']; end = max(meta['t1'], allfr[-1]['t'] + tick); n = int((end - t0) / tick) + 1
SAME = 0.04  # mean grey-level change below this, on a small copy, means the browser sent the same picture again

def thumb(path):
    im = Image.open(path); im.draft('L', (360, 225)); return np.asarray(im.convert('L').resize((288, 180)), dtype=np.int16)

def keep_changes(frames):
    out = [frames[0]]; last = None if frames[0].get('k') else thumb(frames[0]['file'])
    for f in frames[1:]:
        if f.get('k'): out.append(f); last = None; continue  # pictures marked k (a stepped scroll, or a clip filmed with a slowed clock) are all kept
        a = thumb(f['file'])
        if last is None or np.abs(a - last).mean() > SAME: out.append(f); last = a
    return out
EPS = 0.35 * tick; MAXGAP = 0.105

def blend(job):
    a, b, w, dst = job
    A = np.asarray(Image.open(a).convert('RGB'), dtype=np.uint16); B = np.asarray(Image.open(b).convert('RGB'), dtype=np.uint16); k = int(round(w * 256))
    Image.fromarray(((A * (256 - k) + B * k) >> 8).astype(np.uint8)).save(dst, quality=93, subsampling=0)
    return dst

if __name__ == '__main__':
    fr = keep_changes(allfr); plan = []; jobs = []; i = 0
    for k in range(n):
        T = t0 + k * tick
        while i + 1 < len(fr) and fr[i + 1]['t'] <= T + EPS: i += 1
        cur = fr[i]; nxt = fr[i + 1] if i + 1 < len(fr) else None
        if nxt and not cur.get('k') and not nxt.get('k') and T - cur['t'] > EPS and nxt['t'] - T > EPS and nxt['t'] - cur['t'] <= MAXGAP:
            w = (T - cur['t']) / (nxt['t'] - cur['t']); dst = os.path.join(out, 'b%06d.jpg' % k); jobs.append((cur['file'], nxt['file'], w, dst)); plan.append(dst)
        else: plan.append(cur['file'])
    with Pool(int(os.environ.get('FILL_JOBS', '2'))) as p: list(p.imap_unordered(blend, jobs, chunksize=16))
    lines = []; j = 0
    while j < len(plan):
        m = j
        while m + 1 < len(plan) and plan[m + 1] == plan[j]: m += 1
        lines.append("file '%s'" % os.path.abspath(plan[j])); lines.append('duration %.5f' % ((m - j + 1) * tick)); j = m + 1
    lines.append("file '%s'" % os.path.abspath(plan[-1])); open(os.path.join(out, 'list.txt'), 'w').write('\n'.join(lines))
    print('filled %d of %d ticks (%d of %d frames showed something new)' % (len(jobs), n, len(fr), len(allfr)))
