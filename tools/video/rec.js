/* Recorder for the walkthrough video: a normal screen recording. The real app runs in a real (headed) Chromium window on a virtual X display,
   and ffmpeg films that display at 30 frames a second in real time, the way any screen recorder does; nothing is slowed down, sped up or re-timed.
   A visible pointer and click rings are drawn inside the page (the script drives the pointer with synthetic events, so the display has no pointer of its own).
   Captions and title cards are drawn only when CAPTIONS=1 (the default film has none). Needs Playwright, Xvfb and ffmpeg. */
const fs = require('fs'); const path = require('path'); const { spawn, spawnSync } = require('child_process');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CAPTIONS = process.env.CAPTIONS === '1', FPS = +process.env.FPS || 30, DISPLAY = process.env.VDISPLAY || ':99';

/* Runs in every page before its own scripts: one top-layer popover holds the pointer, the caption and the cards, so a modal dialog never covers them. */
function overlay() {
  if (window.top !== window) return;
  const S = (k, v) => { try { return v === undefined ? sessionStorage.getItem(k) : (v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v)); } catch (e) { return null; } };
  let layer, cur, cap, capT, capD, card;
  const css = (el, o) => Object.assign(el.style, o);
  function raise() { try { if (layer.matches(':popover-open')) layer.hidePopover(); layer.showPopover(); } catch (e) { /* older engines */ } }
  function build() {
    if (layer || !document.documentElement) return;
    layer = document.createElement('div'); layer.setAttribute('popover', 'manual'); layer.id = '__vlayer';
    css(layer, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'visible', pointerEvents: 'none', color: '#fff' });
    cur = document.createElement('div'); css(cur, { position: 'fixed', left: '0', top: '0', width: '28px', height: '28px', opacity: '0', transform: 'translate(-100px,-100px)', willChange: 'transform', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.55))' });
    cur.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M5 3l16 10.5-7 1.7 4 7.3-3 1.6-4-7.2L5 22z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    cap = document.createElement('div'); css(cap, { position: 'fixed', left: '50%', bottom: '30px', transform: 'translateX(-50%) translateY(8px)', opacity: '0', transition: 'opacity .32s ease, transform .32s ease', maxWidth: 'min(860px, calc(100vw - 24px))', padding: '13px 22px 14px', borderRadius: '16px', background: 'rgba(10,10,12,.86)', border: '1px solid rgba(255,255,255,.16)', boxShadow: '0 12px 40px rgba(0,0,0,.45)', fontFamily: 'Inter, system-ui, sans-serif', textAlign: 'center', backdropFilter: 'blur(14px)', webkitBackdropFilter: 'blur(14px)' });
    capT = document.createElement('div'); css(capT, { fontSize: 'var(--vcap, 19px)', fontWeight: '600', letterSpacing: '-.01em', color: '#fff' });
    capD = document.createElement('div'); css(capD, { fontSize: 'calc(var(--vcap, 19px) - 3px)', fontWeight: '400', color: 'rgba(255,255,255,.72)', marginTop: '3px', lineHeight: '1.4' });
    cap.append(capT, capD);
    card = document.createElement('div'); css(card, { position: 'fixed', inset: '0', background: '#050505', opacity: '0', transition: 'opacity .5s ease', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', fontFamily: 'Inter, system-ui, sans-serif', color: '#fff', textAlign: 'center' });
    layer.append(card, cur, cap); document.documentElement.appendChild(layer); raise();
    const p = (S('vc.pos') || '').split(','); if (p.length === 2) { place(+p[0], +p[1]); cur.style.opacity = '1'; }
    const c = S('vc.cap'); if (c) { const o = JSON.parse(c); setCap(o.t, o.d, true); }
    const k = S('vc.card'); if (k) { card.innerHTML = k; card.style.transition = 'none'; card.style.opacity = '1'; }
  }
  function place(x, y) { cur.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }
  function setCap(t, d, instant) { capT.textContent = t; capD.textContent = d || ''; capD.style.display = d ? '' : 'none'; if (instant) { cap.style.transition = 'none'; cap.style.opacity = '1'; cap.style.transform = 'translateX(-50%)'; requestAnimationFrame(() => { cap.style.transition = 'opacity .32s ease, transform .32s ease'; }); return; } cap.style.opacity = '1'; cap.style.transform = 'translateX(-50%)'; }
  window.__cap = (t, d) => { build(); S('vc.cap', JSON.stringify({ t, d })); cap.style.transition = 'opacity .32s ease, transform .32s ease'; setCap(t, d); raise(); };
  window.__capOff = () => { build(); S('vc.cap', null); cap.style.opacity = '0'; cap.style.transform = 'translateX(-50%) translateY(8px)'; };
  window.__card = (html) => { build(); S('vc.card', html); card.style.transition = 'opacity .5s ease'; card.innerHTML = html; requestAnimationFrame(() => { card.style.opacity = '1'; }); raise(); };
  window.__cardOff = () => { build(); S('vc.card', null); card.style.opacity = '0'; };
  window.__vcap = (px) => { build(); layer.style.setProperty('--vcap', px + 'px'); };
  window.__curOff = (off) => { build(); cur.style.display = off ? 'none' : ''; };
  function ring(x, y) {
    build(); const r = document.createElement('div'); css(r, { position: 'fixed', left: (x - 22) + 'px', top: (y - 22) + 'px', width: '44px', height: '44px', borderRadius: '50%', border: '2.5px solid rgba(255,176,46,.95)', background: 'rgba(255,176,46,.18)', pointerEvents: 'none' });
    layer.appendChild(r); r.animate([{ transform: 'scale(.35)', opacity: 1 }, { transform: 'scale(1.35)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => r.remove();
  }
  window.__glide = (ax, ay, dx, dy, nx, ny, bend, ms) => new Promise((res) => { /* the pointer drawn along the glide curve once per displayed frame, however often the script's real mouse events get through */
    build(); cur.style.opacity = '1'; window.__gliding = true; const t0 = performance.now(); let x = ax, y = ay;
    (function f(now) { const k = Math.min(1, (now - t0) / ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, b = Math.sin(Math.PI * e) * bend; x = ax + dx * e + nx * b; y = ay + dy * e + ny * b; place(x, y); if (k < 1) requestAnimationFrame(f); else { window.__gliding = false; S('vc.pos', x + ',' + y); res(); } })(t0);
  });
  addEventListener('mousemove', (e) => { build(); cur.style.opacity = '1'; if (!window.__gliding) place(e.clientX, e.clientY); S('vc.pos', e.clientX + ',' + e.clientY); }, { capture: true, passive: true });
  addEventListener('mousedown', (e) => { build(); ring(e.clientX, e.clientY); cur.animate([{ filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.55)) brightness(1)' }, { filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.55)) brightness(.7)' }, { filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.55)) brightness(1)' }], { duration: 220 }); }, { capture: true, passive: true });
  addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t) { build(); ring(t.clientX, t.clientY); } }, { capture: true, passive: true });
  new MutationObserver(() => raise()).observe(document, { attributes: true, attributeFilter: ['open'], subtree: true });
  document.addEventListener('DOMContentLoaded', build);
}
const OVERLAY_SRC = '(' + overlay.toString() + ')()';

class Rec {
  /* opt.w / opt.h: size of the page area filmed (default 1440 x 900); opt.display: the X display it is on (default :99) */
  constructor(page, dir, opt) { this.page = page; this.dir = dir; this.opt = opt || {}; this.mouse = { x: 720, y: 450 }; fs.mkdirSync(dir, { recursive: true }); }
  async start() {
    const o = this.opt, w = o.w || 1440, h = o.h || 900; this.raw = path.join(this.dir, 'raw.mkv');
    this.ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'x11grab', '-framerate', String(FPS), '-video_size', w + 'x' + h, '-draw_mouse', '0', '-i', (o.display || DISPLAY) + '.0+0,0',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '14', '-threads', '1', '-pix_fmt', 'yuv420p', this.raw], { stdio: ['pipe', 'ignore', 'inherit'] });
    this.closed = new Promise((r) => this.ff.on('close', r));
    for (let i = 0; i < 60 && !(fs.existsSync(this.raw) && fs.statSync(this.raw).size > 2000); i++) await sleep(50); /* the recorder is running once its first frames are on disk */
    this.t0 = Date.now() / 1000; await sleep(150);
  }
  async stop() { await sleep(250); this.t1 = Date.now() / 1000; try { this.ff.stdin.write('q'); } catch (e) { /* gone */ } await this.closed; }
  /* easing pointer move, as often as the browser takes a step */
  async glide(x, y, ms) {
    const p = this.page, a = { x: this.mouse.x, y: this.mouse.y }, dx = x - a.x, dy = y - a.y, dist = Math.hypot(dx, dy); ms = ms || Math.max(380, Math.min(1100, 260 + dist * 0.9));
    const nx = -dy / (dist || 1), ny = dx / (dist || 1), bend = Math.min(60, dist * 0.08), t0 = Date.now();
    const shown = p.evaluate((a) => window.__glide(...a), [a.x, a.y, dx, dy, nx, ny, bend, ms]).catch(() => {}); /* the visible pointer; the loop below sends the real mouse events along the same curve */
    for (;;) {
      const k = Math.min(1, (Date.now() - t0) / ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, b = Math.sin(Math.PI * e) * bend;
      await p.mouse.move(a.x + dx * e + nx * b, a.y + dy * e + ny * b); if (k >= 1) break; await sleep(4);
    }
    await shown; this.mouse = { x, y };
  }
  async box(sel) { /* the page may still be gliding to the element: measure until two readings agree */
    const l = typeof sel === 'string' ? this.page.locator(sel).first() : sel; await l.waitFor({ state: 'visible', timeout: 36000 });
    await this.page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; }); await l.scrollIntoViewIfNeeded().catch(() => {});
    let b = await l.boundingBox(); for (let i = 0; i < 12; i++) { await sleep(90); const c = await l.boundingBox(); if (c && b && Math.abs(c.x - b.x) < 0.5 && Math.abs(c.y - b.y) < 0.5) { b = c; break; } b = c; }
    if (!b) throw new Error('no box for ' + sel); return b; }
  async moveTo(sel, o) { o = o || {}; const b = await this.box(sel); await this.glide(b.x + b.width * (o.fx == null ? 0.5 : o.fx), b.y + b.height * (o.fy == null ? 0.5 : o.fy), o.ms); }
  async click(sel, o) { o = o || {}; await this.moveTo(sel, o); await sleep(o.pause == null ? 220 : o.pause); await this.page.mouse.down(); await sleep(70); await this.page.mouse.up(); await sleep(o.after == null ? 350 : o.after); }
  async tap(sel, o) { o = o || {}; const b = await this.box(sel); await this.page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(o.after == null ? 450 : o.after); }
  async type(sel, text, delay) { await this.click(sel); await this.page.keyboard.type(text, { delay: delay || 55 }); }
  /* Scroll the page (or a scroller inside it) along an eased curve, driven by the browser's own frame clock, in real time. */
  async scroll(to, ms, sel) {
    await this.page.evaluate(([to, ms, sel]) => new Promise((res) => {
      const el = sel ? document.querySelector(sel) : (document.scrollingElement || document.documentElement), from = el.scrollTop, t0 = performance.now(); document.documentElement.style.scrollBehavior = 'auto'; /* the page's own smooth scrolling would fight this curve */
      const ez = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
      (function f(now) { const k = Math.min(1, (now - t0) / ms); el.scrollTop = from + (to - from) * ez(k); if (k < 1) requestAnimationFrame(f); else res(); })(t0);
    }), [to, ms, sel || null]);
  }
  async curOff(off) { await this.page.evaluate((o) => window.__curOff(o), !!off); }
  async cap(t, d) { if (!CAPTIONS) return; await this.page.evaluate(([t, d]) => window.__cap(t, d), [t, d || '']); }
  async capOff() { if (!CAPTIONS) return; await this.page.evaluate(() => window.__capOff()); }
  async card(html) { if (!CAPTIONS) return; await this.page.evaluate((h) => window.__card(h), html); }
  async cardOff() { if (!CAPTIONS) return; await this.page.evaluate(() => window.__cardOff()); }
}

/* raw screen recording -> one mp4 (30 fps, 1440x900 unless o.w / o.h say otherwise), with a short fade in and out. Returns its length in seconds. */
function encode(dir, out, o) {
  o = o || {}; const raw = path.join(dir, 'raw.mkv'); const pr = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', raw]); const total = parseFloat(String(pr.stdout)) || 0; if (!(total > 0)) throw new Error('empty recording in ' + dir);
  const W = o.w || 1440, H = o.h || 900, fade = o.fade == null ? 0.35 : o.fade;
  let vf = o.vf || ('scale=' + W + ':' + H + ':flags=lanczos'); vf += ',fps=' + FPS + ',format=yuv420p'; if (fade) vf += ',fade=t=in:st=0:d=' + fade + ',fade=t=out:st=' + Math.max(0, total - fade).toFixed(3) + ':d=' + fade;
  const tmp = out.replace(/\.mp4$/, '.tmp.mp4'), r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-vf', vf, '-r', String(FPS), '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', tmp]);
  if (r.status) throw new Error('ffmpeg: ' + r.stderr); fs.renameSync(tmp, out); return total;
}
module.exports = { Rec, encode, OVERLAY_SRC, sleep, CAPTIONS, FPS, DISPLAY };
