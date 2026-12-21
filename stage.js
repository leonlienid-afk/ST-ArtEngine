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

const fs = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
document.getElementById('fs').addEventListener('click', fs);
addEventListener('dblclick', fs);
addEventListener('keydown', e => { if (e.key === 'f' || e.key === 'F') fs(); });
