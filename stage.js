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
