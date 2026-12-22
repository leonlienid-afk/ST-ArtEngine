// Pop-out stage window: shows the scene the SillyTavern tab sends over a BroadcastChannel.
// It never writes SillyTavern settings; it only displays.
import { Stage } from './engine.js';
import { Director } from './director.js';

const stage = new Stage(document.getElementById('stage'), { emptyText: 'Nothing on stage yet. Pick a background or open a chat with a linked character.' });
const status = document.getElementById('status');
const bc = new BroadcastChannel('art_engine');
let last = 0, base = null;

bc.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'scene') { last = Date.now(); status.hidden = true; base = m.scene; show(); }
    if (m.type === 'vn') setVn(m);
    if (m.type === 'ping') { last = Date.now(); status.hidden = true; bc.postMessage({ type: 'here' }); }
};
// say hello now and whenever the SillyTavern tab may have reloaded, so it sends the current scene
const hello = () => bc.postMessage({ type: 'hello' });
hello();
setInterval(() => {
    if (Date.now() - last > 6000) { status.hidden = false; hello(); }
}, 3000);
addEventListener('beforeunload', () => bc.postMessage({ type: 'bye' }));

const back = document.getElementById('back');
let wantFs = false, leaving = false;
const enterFs = () => document.documentElement.requestFullscreen().then(() => { wantFs = true; back.hidden = true; }).catch(() => {});
const fs = () => {
    if (document.fullscreenElement) { leaving = true; wantFs = false; document.exitFullscreen(); }
    else enterFs();
};
// If page fullscreen ends without being asked to (the browser can end it, e.g. when focus moves),
// offer a one-click way back. Browser fullscreen (F11) isn't affected.
document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) return;
    if (wantFs && !leaving) { back.hidden = false; clearTimeout(back.t); back.t = setTimeout(() => { back.hidden = true; }, 15000); }
    wantFs = false; leaving = false;
});
back.addEventListener('click', e => { e.stopPropagation(); enterFs(); });
document.getElementById('fs').addEventListener('click', e => { e.currentTarget.blur(); fs(); });
addEventListener('dblclick', () => { if (!vn.on) fs(); }); // in visual novel mode, clicks turn the page
addEventListener('keydown', e => { if (e.key === 'f' || e.key === 'F') fs(); });

/* ---------- zoom and pan ----------
   The wheel zooms in toward the mouse. While zoomed, moving the mouse looks around: the mouse's place
   in the window picks the place in the scene, so the spot under the mouse stays put while zooming.
   Leaving the window, Esc or 0 springs back to the full shot. */
const root = document.getElementById('stage'), chip = document.getElementById('zoom');
const MAXZ = 4;
let seenX = null, seenY = null;
let zoom = 1, shown = 1, mx = .5, my = .5, sx = .5, sy = .5, raf = 0;
const frame = () => {
    // ease toward the target so zooming and looking around glide
    shown += (zoom - shown) * .18; sx += (mx - sx) * .14; sy += (my - sy) * .14;
    const settled = Math.abs(zoom - shown) < .002 && Math.abs(mx - sx) < .0005 && Math.abs(my - sy) < .0005;
    if (settled) { shown = zoom; sx = mx; sy = my; }
    const W = innerWidth, H = innerHeight;
    root.style.transform = shown > 1.001 ? `translate(${(-sx * (shown - 1) * W).toFixed(1)}px,${(-sy * (shown - 1) * H).toFixed(1)}px) scale(${shown.toFixed(4)})` : '';
    raf = settled ? 0 : requestAnimationFrame(frame);
};
const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
const showChip = () => {
    chip.textContent = zoom > 1.01 ? `${zoom.toFixed(1)}× · Esc to reset` : '';
    chip.classList.toggle('on', zoom > 1.01); clearTimeout(chip.t);
    chip.t = setTimeout(() => chip.classList.remove('on'), 1600);
};
const setZoom = z => { zoom = Math.min(MAXZ, Math.max(1, z)); showChip(); kick(); };
const reset = () => setZoom(1);
addEventListener('wheel', e => {
    e.preventDefault();
    mx = e.clientX / innerWidth; my = e.clientY / innerHeight;
    if (zoom === 1) { sx = mx; sy = my; } // start the zoom right where the mouse is
    setZoom(zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? .05 : .0015)));
}, { passive: false });
addEventListener('mousemove', e => {
    // browsers also send a mousemove when the page moves under a resting mouse; that isn't the mouse in use
    if (e.screenX !== seenX || e.screenY !== seenY) { seenX = e.screenX; seenY = e.screenY; director.touch(); }
    mx = e.clientX / innerWidth; my = e.clientY / innerHeight; if (zoom > 1) kick();
});
for (const t of ['mousedown', 'wheel']) addEventListener(t, () => director.touch(), { passive: true });
document.documentElement.addEventListener('mouseleave', () => { reset(); director.leave(); });
addEventListener('blur', reset);
addEventListener('keydown', e => { if (e.key === 'Escape' || e.key === '0') reset(); });
addEventListener('resize', kick);

/* ---------- visual novel mode ----------
   SillyTavern sends the latest reply as beats; this window keeps its own place in it. While a line is up,
   its speaker is the one highlighted, talking and framed, instead of whoever spoke last in the reply. */
const $ = id => document.getElementById(id);
const box = $('vn'), still = matchMedia('(prefers-reduced-motion: reduce)');
const vn = { on: false, key: null, beats: [], i: 0, n: 0, live: false, timer: 0, auto: false, hidden: false };
const CPS = 55; // letters typed per second
const lenOf = b => b.runs.reduce((n, r) => n + r.t.length + 1, 0);
const typing = () => { const b = vn.beats[vn.i]; return !!b && vn.n < lenOf(b); };

const director = new Director(stage, {
    busy: () => zoom > 1,
    inset: () => box.hidden ? 0 : Math.min(.4, 1 - box.getBoundingClientRect().top / innerHeight),
});
const put = sc => { stage.set(sc); director.update(sc); };
/** The scene as sent, or as the current beat calls for. With the director cam on, close shots are its job,
    so between its moves the full stage is shown. */
function show() {
    if (!base) return;
    const b = vn.on && vn.beats[vn.i], own = base.director && base.motion !== 'off' && !still.matches;
    if (!b) { put(own ? { ...base, shot: 'wide' } : base); return; }
    const line = b.k === 'say';
    // captions keep the shot they follow, so the camera isn't going in and out all the time
    const opened = vn.beats.slice(0, vn.i + 1).some(x => x.k === 'say');
    put({ ...base, speaker: line ? b.who : null, talking: line && typing() ? b.who : null, shot: !own && base.camera && opened ? 'close' : 'wide' });
}
function setVn(m) {
    const was = vn.beats, same = m.key === vn.key && m.on === vn.on;
    vn.on = !!m.on; vn.live = !!m.live; vn.beats = vn.on ? m.beats || [] : [];
    // the same reply growing or being touched up keeps the place; anything else starts from its first beat
    const keeps = same && was[0] && vn.beats[0] && was[0].runs[0].t === vn.beats[0].runs[0].t;
    vn.key = m.key;
    if (!keeps) { vn.i = 0; vn.n = 0; }
    else if (vn.i >= vn.beats.length) { vn.i = vn.beats.length - 1; vn.n = lenOf(vn.beats[vn.i]); }
    $('vntools').hidden = !vn.on;
    draw(); show(); tick();
}
function draw() {
    const b = vn.beats[vn.i];
    box.hidden = !vn.on || !b || vn.hidden; if (!b) return;
    box.classList.toggle('cap', b.k === 'cap');
    $('vnname').textContent = b.name;
    const t = $('vntext'); t.textContent = '';
    let left = vn.n;
    for (const r of b.runs) {
        // the untyped rest is laid out but invisible, so lines don't jump while typing
        for (const [txt, rest] of [[r.t.slice(0, left), false], [r.t.slice(Math.max(0, left)), true]]) {
            if (!txt) continue;
            const s = document.createElement('span'); s.textContent = txt;
            s.className = (b.k === 'say' && !r.q ? 'soft' : '') + (rest ? ' rest' : ''); t.append(s);
        }
        t.append(' '); left = Math.max(0, left - r.t.length - 1);
    }
    $('vnpos').textContent = `${vn.i + 1} / ${vn.beats.length}${vn.live ? '…' : ''}`;
    $('vnpos').classList.toggle('more', !typing() && vn.i < vn.beats.length - 1);
}
/** Types the current beat, then (on Auto) waits long enough to read it and goes on. */
function tick() {
    clearTimeout(vn.timer);
    const b = vn.beats[vn.i]; if (!vn.on || !b) return;
    if (typing()) {
        const t0 = performance.now(), n0 = vn.n, len = lenOf(b), instant = still.matches || base?.motion === 'off';
        const step = () => {
            vn.n = instant ? len : Math.min(len, n0 + Math.ceil((performance.now() - t0) / 1000 * CPS));
            draw();
            if (typing()) vn.timer = setTimeout(step, 33); else { show(); tick(); }
        };
        step(); return;
    }
    if (vn.auto && !vn.hidden && vn.i < vn.beats.length - 1) vn.timer = setTimeout(next, 900 + lenOf(b) * 32);
}
function go(i, done) { vn.i = i; vn.n = done ? lenOf(vn.beats[i]) : 0; draw(); show(); tick(); }
function next() {
    if (!vn.on || !vn.beats.length) return;
    if (vn.hidden) { hide(); return; }
    if (typing()) { vn.n = lenOf(vn.beats[vn.i]); draw(); show(); tick(); return; } // first click finishes the line
    if (vn.i < vn.beats.length - 1) go(vn.i + 1);
}
const prev = () => { if (vn.on && vn.i > 0) go(vn.i - 1, true); };
const press = (id, on) => $(id).setAttribute('aria-pressed', on);
function hide() { if (!vn.on) return; vn.hidden = !vn.hidden; press('vnhide', vn.hidden); draw(); tick(); }
function auto() { if (!vn.on) return; vn.auto = !vn.auto; press('vnauto', vn.auto); try { localStorage.setItem('ae_vnauto', vn.auto ? '1' : ''); } catch { /* not kept */ } tick(); }
try { vn.auto = !!localStorage.getItem('ae_vnauto'); press('vnauto', vn.auto); } catch { /* not kept */ }
for (const [id, fn] of [['vnback', prev], ['vnauto', auto], ['vnhide', hide]]) $(id).addEventListener('click', e => { e.currentTarget.blur(); fn(); });
addEventListener('click', e => { if (!e.target.closest('button')) next(); });
addEventListener('keydown', e => {
    if (!vn.on || e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key.toLowerCase(), onButton = e.target.closest?.('button');
    if ((k === ' ' || k === 'enter') && !onButton || k === 'arrowright') { e.preventDefault(); if (!e.repeat) next(); }
    else if (k === 'arrowleft') prev();
    else if (k === 'a') auto();
    else if (k === 'h') hide();
});
