/* Joins the clips in the story's order into one mp4 (same size, rate and encoder settings, so the streams are copied, not re-encoded).
   Usage: node tools/video/join.js [out.mp4]   (reads OUT/clips, default /home/claude/nexus-video) */
const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');
const OUT = process.env.OUT || '/home/claude/nexus-video', ORDER = ['intro', 'landing', 'signin', 'owner1', 'owner2', 'emergency', 'drills', 'circle', 'share', 'settings', 'family-a', 'family-b', 'admin', 'light', 'phone', 'outro'];
const have = ORDER.filter((n) => fs.existsSync(path.join(OUT, 'clips', n + '.mp4'))); const list = path.join(OUT, 'list.txt');
fs.writeFileSync(list, have.map((n) => "file '" + path.join(OUT, 'clips', n + '.mp4') + "'").join('\n'));
const out = process.argv[2] || path.join(OUT, 'nexus-walkthrough-v5.mp4'), tmp = out.replace(/\.mp4$/, '.tmp.mp4');
const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', tmp]); if (r.status) throw new Error(r.stderr + '');
fs.renameSync(tmp, out); console.log('joined', have.join(', '), '->', out);
