// Pop-out stage window: shows the scene the SillyTavern tab sends over a BroadcastChannel.
// It never writes SillyTavern settings; it only displays.
import { Stage } from './engine.js';

const stage = new Stage(document.getElementById('stage'), { emptyText: 'Nothing on stage yet. Pick a background or open a chat with a linked character.' });
const status = document.getElementById('status');
const bc = new BroadcastChannel('art_engine');
let last = 0;

bc.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'scene') { last = Date.now(); status.hidden = true; stage.set(m.scene); }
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
document.getElementById('fs').addEventListener('click', fs);
addEventListener('dblclick', fs);
addEventListener('keydown', e => { if (e.key === 'f' || e.key === 'F') fs(); });

/* ---------- zoom and pan ----------
   The wheel zooms in toward the mouse. While zoomed, moving the mouse looks around: the mouse's place
   in the window picks the place in the scene, so the spot under the mouse stays put while zooming.
   Leaving the window, Esc or 0 springs back to the full shot. */
const root = document.getElementById('stage'), chip = document.getElementById('zoom');
const MAXZ = 4;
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
addEventListener('mousemove', e => { mx = e.clientX / innerWidth; my = e.clientY / innerHeight; if (zoom > 1) kick(); });
document.documentElement.addEventListener('mouseleave', reset);
addEventListener('blur', reset);
addEventListener('keydown', e => { if (e.key === 'Escape' || e.key === '0') reset(); });
addEventListener('resize', kick);
