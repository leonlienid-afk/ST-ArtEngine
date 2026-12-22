// Art Engine: a floating, resizable window that composites characters' transparent art
// over a shared background library (the stage), and keeps each character's images
// sorted into outfits. The stage can be popped out into its own window for a second monitor.
// Images are uploaded to SillyTavern's user images folder; only metadata lives in settings.

import { Stage, analyze, guessCal, isSprite, HEADS, DEFAULT_HEIGHT } from './engine.js';
import { toBeats, domText } from './vn.js';

const MODULE = 'art_engine';
const BG_FOLDER = 'ArtEngine_Backgrounds';
const DEFAULTS = {
    v: 2, autoOpen: true, followChat: true, calOnImport: true, openCast: true,
    ai: { on: true, mode: 'tag', depth: 1 },
    vn: { on: true, linesOnly: false },
    chars: {}, bgs: [],
    scene: { bg: null, blur: 4, cast: [], pos: {}, flip: {}, lockBg: false, lockOutfit: {}, lockCast: false, motion: 'subtle', focus: true, bloom: true, finish: 50, camera: true, director: true },
    layout: null, view: 'stage', gid: null,
};
const FORMATS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp' };
const SLIDERS = [
    { k: 'size', label: 'Size', min: 40, max: 200 },
    { k: 'light', label: 'Light match', min: 0, max: 100 },
    { k: 'match', label: 'Color match', min: 0, max: 100 },
    { k: 'br', label: 'Brightness', min: 50, max: 150 },
    { k: 'sat', label: 'Saturation', min: 0, max: 200 },
    { k: 'haze', label: 'Haze', min: 0, max: 100 },
    { k: 'rim', label: 'Rim light', min: 0, max: 100 },
    { k: 'grain', label: 'Grain', min: 0, max: 100 },
    { k: 'soft', label: 'Edge soften', min: 0, max: 100 },
    { k: 'shadow', label: 'Ground shadow', min: 0, max: 100 },
];

const ctx = () => SillyTavern.getContext();
let S;            // settings
let P = null;     // the open window, if any
let zTop = 2100;
const bc = new BroadcastChannel('art_engine');
let popWin = null, popSeen = 0;

/* ---------- helpers ---------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
/** Paths are stored as "user/images/<folder>/<file>" (no leading slash, forward slashes). */
const normPath = path => String(path).replace(/\\/g, '/').replace(/^\/+/, '');
/** Absolute URL, so the pop-out window (served from the extension folder) resolves it too. */
const abs = path => new URL(encodeURI(normPath(path)), document.baseURI).href;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const save = () => { ctx().saveSettingsDebounced(); saveChatScene(); };
const toast = (type, msg) => window.toastr?.[type]?.(msg, 'Art Engine');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function parseH(s) {
    s = String(s).trim().toLowerCase().replace(/[’′]/g, "'").replace(/[”″]/g, '"'); let m;
    if ((m = s.match(/^(\d+(?:\.\d+)?)\s*cm$/))) return +m[1];
    if ((m = s.match(/^(\d)\s*(?:'|ft|feet)\s*(\d{1,2}(?:\.\d+)?)?\s*(?:"|in|inches)?$/))) return Math.round((+m[1] * 12 + (+m[2] || 0)) * 2.54);
    if ((m = s.match(/^(\d+(?:\.\d+)?)$/))) { const v = +m[1]; return v < 10 ? Math.round(v * 30.48) : v; }
    return null;
}
function fmtH(cm) { const i = Math.round(cm / 2.54); return `${Math.round(cm)} cm (${Math.floor(i / 12)}′${i % 12}″)`; }
const validH = v => v && v >= 50 && v <= 260;

/* ---------- settings + migration from version 1 ---------- */

function loadSettings() {
    const all = ctx().extensionSettings;
    const old = all[MODULE] || {};
    S = all[MODULE] = Object.assign(structuredClone(DEFAULTS), old);
    S.scene = Object.assign(structuredClone(DEFAULTS.scene), old.scene || {});
    S.ai = Object.assign(structuredClone(DEFAULTS.ai), old.ai || {});
    S.vn = Object.assign(structuredClone(DEFAULTS.vn), old.vn || {});
    if ((old.v || 1) < 2) {
        // v1 had location/outfit/mood tags and category tabs. Only outfits are kept.
        for (const c of Object.values(S.chars)) {
            const outfits = new Map();
            const want = name => { if (!name) return null; const k = name.toLowerCase(); if (!outfits.has(k)) outfits.set(k, { id: uid(), name }); return outfits.get(k).id; };
            for (const cat of c.cats || []) want(cat.tags?.outfit);
            for (const i of c.imgs || []) i.outfit = want(i.tags?.outfit);
            c.outfits = [...outfits.values()];
            delete c.cats;
            for (const i of c.imgs || []) delete i.tags;
        }
        S.layout = null; S.v = 2;
        save();
    }
    for (const c of Object.values(S.chars)) {
        c.outfits ||= []; c.imgs ||= []; c.height ??= null;
        for (const i of c.imgs) { i.path = normPath(i.path); i.look ||= {}; }
    }
}

const charList = () => Object.values(S.chars).sort((a, b) => a.name.localeCompare(b.name));
const stChar = avatar => ctx().characters.find(c => c.avatar === avatar);
function galleryFolder(avatar, fallback) {
    const ch = avatar && stChar(avatar);
    return ctx().extensionSettings.gallery?.folders?.[avatar] ?? ch?.name ?? fallback;
}
/** The image a character currently shows on stage. */
function currentImg(c) {
    return c.imgs.find(i => i.id === c.cur) || c.imgs.find(i => i.kind !== 'full') || c.imgs[0] || null;
}
const outfitName = (c, id) => c.outfits.find(o => o.id === id)?.name || 'Unsorted';

/* ---------- each chat keeps its own scene ----------
   S.scene and each character's `cur` hold the scene on screen. What belongs to the story is also kept in
   the chat's own metadata, so opening another chat never shows this one's outfits, background or pins. */

let openChat = null, savedScene = '';
function chatScene() {
    const { bg, cast, pos, flip, lockBg, lockOutfit, lockCast, fresh } = S.scene;
    return { bg, cast, pos, flip, lockBg, lockOutfit, lockCast, fresh: !!fresh, fixed: fixedIds(),
        cur: Object.fromEntries(Object.values(S.chars).filter(c => c.cur).map(c => [c.id, c.cur])) };
}
/** Only writes when the scene really changed, so just opening a chat never touches its file. */
function saveChatScene() {
    const c = ctx();
    if (!openChat || c.chatId !== openChat || !c.chatMetadata) return;
    const now = JSON.stringify(chatScene());
    if (now === savedScene) return;
    savedScene = now;
    c.chatMetadata[MODULE] = JSON.parse(now);
    c.saveMetadataDebounced?.();
}

/* ---------- the scene, shared with the pop-out ---------- */

function buildScene() {
    const bg = S.bgs.find(b => b.id === S.scene.bg);
    const cast = [];
    for (const cid of S.scene.cast) {
        const c = S.chars[cid], img = c && currentImg(c);
        if (!img) continue;
        cast.push({ key: cid, url: abs(img.path), height: c.height || DEFAULT_HEIGHT, cal: img.cal || null, look: img.look || {}, pos: S.scene.pos[cid] || null, flip: S.scene.flip[cid] ?? null });
    }
    return { bg: bg ? { url: abs(bg.path), horizon: bg.horizon ?? null } : null, blur: S.scene.blur ?? 4, cast, motion: S.scene.motion || 'subtle', focus: S.scene.focus !== false, speaker, talking,
        bloom: S.scene.bloom !== false, finish: S.scene.finish ?? 50, shot: S.scene.camera !== false ? shot : 'wide', camera: S.scene.camera !== false, director: S.scene.director !== false };
}

/* ---------- who's speaking (for speaker focus) ---------- */

let speaker = null, talking = null;
/** The Art Engine character behind a chat message, by card avatar (group messages record it) or by name. */
function charForMessage(m) {
    const c = ctx();
    const avatar = m.original_avatar || (!c.groupId && c.characterId != null ? c.characters[c.characterId]?.avatar : c.characters.find(ch => ch.name === m.name)?.avatar);
    const linked = linkedTo(avatar) || charList().find(x => x.name === m.name);
    if (linked) return linked;
    // a narrator plays several characters: work out who spoke from the text
    return avatar && openCast() ? speakerFromText(m.mes) : null;
}
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Who speaks last in a narrated passage: the on-stage character named in the last paragraph with
    dialogue (or written as "Name: ..."), else the one named most. Only first and full names count,
    so a shared surname doesn't confuse sisters. */
function speakerFromText(text) {
    const cast = S.scene.cast.map(id => S.chars[id]).filter(Boolean);
    if (!cast.length || !text) return null;
    const pats = cast.map(c => {
        const first = c.name.split(/\s+/)[0], names = [c.name, ...(first.length >= 3 && first !== c.name ? [first] : [])];
        return { c, re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(reEsc).join('|')})(?![\\p{L}\\p{N}])`, 'giu') };
    });
    const firstNamed = para => {
        let best = null, at = Infinity;
        for (const { c, re } of pats) { re.lastIndex = 0; const m = re.exec(para); if (m && m.index < at) { at = m.index; best = c; } }
        return best;
    };
    const paras = String(text).replace(TAG_RE, '').split(/\n+/).filter(p => p.trim());
    for (let i = paras.length - 1; i >= 0; i--) {
        if (!/["“”«»「」]/.test(paras[i]) && !/^\s*[*_]*[\p{L} .'-]{2,40}[*_]*\s*:/u.test(paras[i])) continue;
        // the speaker is named in the narration around the quote, not inside it ("Fleur," Apolline said)
        const outside = paras[i].replace(/"[^"]*"|“[^”]*”|«[^»]*»|「[^」]*」/g, ' ');
        const who = firstNamed(outside) || firstNamed(paras[i]); if (who) return who;
    }
    let best = null, n = 0;
    for (const { c, re } of pats) { const k = (String(text).match(re) || []).length; if (k > n) { n = k; best = c; } }
    return best;
}
/** Camera direction: a new place or new company gets a wide shot; once a conversation between at most
    two characters is under way, the camera moves in. Decided per finished reply, not while one streams. */
let shot = 'wide';
function pickShot() {
    const replies = (ctx().chat || []).filter(m => m && !m.is_user && !m.is_system), last = replies.at(-1);
    if (replies.length < 2 || S.scene.cast.length > 2 || last.extra?.art_engine?.wide) return 'wide';
    return /["“”«»「」]/.test(last.mes) ? 'close' : 'wide';
}
/** The last character who spoke; a user message doesn't clear it. */
function updateSpeaker() {
    const chat = ctx().chat || [];
    let who = null;
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        who = charForMessage(m)?.id || null; break;
    }
    const sh = pickShot();
    if (who !== speaker || sh !== shot) { speaker = who; shot = sh; pushScene(); }
}
function setSpeaker(id) { if (id && id !== speaker) { speaker = id; pushScene(); } }
/** While a reply streams in, its character moves as if talking. */
let drafted = null;
let draftedAvatar = null, talkCheck = 0, genType = null;
function startTalking(text) {
    // a linked card's character talks; a narrator's talker follows the text as it streams in
    if (genType === 'impersonate' || genType === 'quiet') return;
    const now = Date.now();
    if (talking && now - talkCheck < 400) return;
    talkCheck = now;
    const c = ctx();
    const avatar = c.groupId ? draftedAvatar : c.characters[c.characterId]?.avatar;
    const who = drafted || linkedTo(avatar)?.id || (avatar && openCast() ? speakerFromText(typeof text === 'string' ? text : '')?.id : null);
    if (!who || who === talking) return;
    speaker = talking = who; pushScene();
}
function stopTalking() { drafted = draftedAvatar = null; if (talking) { talking = null; pushScene(); } }

/* ---------- visual novel mode: the latest reply, as beats for the pop-out ---------- */

/** Reads the message as drawn in the chat, so regex scripts, macros and hidden parts are already dealt with.
    While a reply streams in, only its finished paragraphs are sent. */
function vnMessage(live) {
    if (!S.vn.on) return { type: 'vn', on: false };
    const c = ctx(), chat = c.chat || [];
    let i = chat.length - 1; while (i >= 0 && (!chat[i] || chat[i].is_user || chat[i].is_system)) i--;
    const m = chat[i], el = i >= 0 && document.querySelector(`#chat .mes[mesid="${i}"] .mes_text`);
    const out = { type: 'vn', on: true, live: !!live, key: `${c.chatId}|${i}|${m?.swipe_id ?? 0}`, beats: [] };
    if (!el) return out;
    let text = domText(el).replace(TAG_RE, '');
    if (live) text = text.slice(0, text.lastIndexOf('\n') + 1);
    // the card behind this reply: its own character speaks by default, a narrator doesn't
    const cards = chatAvatars().map(stChar).filter(Boolean);
    const card = m.original_avatar ? stChar(m.original_avatar) : c.groupId ? c.characters.find(x => x.name === m.name) : cards[0];
    const linked = linkedTo(card?.avatar), first = (card?.name || '').split(/\s+/)[0];
    const people = [...charList().map(x => ({ id: x.id, name: x.name })), { id: null, name: c.name1 }, ...cards.filter(x => !linkedTo(x.avatar)).map(x => ({ id: null, name: x.name }))];
    const def = linked ? { id: linked.id, name: linked.name }
        : first.length >= 3 && new RegExp(`(?<!\\p{L})${reEsc(first)}(?!\\p{L})`, 'u').test(text) ? { id: null, name: card.name } : null;
    const beats = toBeats(text, { people, def, user: c.name1 }), lines = beats.filter(b => b.k === 'say');
    out.beats = S.vn.linesOnly && (lines.length || live) ? lines : beats;
    return out;
}
let vnQ = 0, vnAt = 0;
function pushVn() { clearTimeout(vnQ); vnQ = setTimeout(() => bc.postMessage(vnMessage(false)), 60); }
function streamVn() {
    if (!S.vn.on || genType === 'quiet' || genType === 'impersonate' || Date.now() - vnAt < 250 || !popOpen()) return;
    vnAt = Date.now(); bc.postMessage(vnMessage(true));
}

let pushQ = 0;
function pushScene() {
    cancelAnimationFrame(pushQ);
    pushQ = requestAnimationFrame(() => {
        const sc = buildScene();
        if (P?.stage) P.stage.set({ ...sc, sel: P.ssel }).then(() => updateDrawer());
        bc.postMessage({ type: 'scene', scene: sc });
    });
}
bc.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'hello') { popSeen = Date.now(); bc.postMessage({ type: 'scene', scene: buildScene() }); bc.postMessage(vnMessage(false)); renderPopBtn(); }
    if (m.type === 'here') { const was = popOpen(); popSeen = Date.now(); if (!was) renderPopBtn(); }
    if (m.type === 'bye') { popSeen = 0; popWin = null; setTimeout(renderPopBtn, 100); }
};
setInterval(() => bc.postMessage({ type: 'ping' }), 3000);
const popOpen = () => (popWin && !popWin.closed) || Date.now() - popSeen < 8000;
function popOut() {
    const url = new URL('./stage.html', import.meta.url).href;
    popWin = window.open(url, 'ae_stage', 'popup,width=1280,height=760');
    if (!popWin) toast('warning', 'The browser blocked the pop-out window. Allow pop-ups for SillyTavern and try again.');
    else { popWin.focus(); setTimeout(renderPopBtn, 500); }
}
function renderPopBtn() { P?.el.querySelector('[data-a=popout]')?.classList.toggle('on', popOpen()); }

/* ---------- server calls ---------- */

function readBase64(file) {
    return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1]);
        r.onerror = () => rej(r.error);
        r.readAsDataURL(file);
    });
}
async function upload(file, folder) {
    const res = await fetch('/api/images/upload', {
        method: 'POST', headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ image: await readBase64(file), format: FORMATS[file.type], filename: `ae_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ch_name: folder }),
    });
    if (!res.ok) throw new Error(await res.text());
    return normPath((await res.json()).path);
}
async function listFolder(folder) {
    const res = await fetch('/api/images/list', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ folder }) });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()).map(f => `user/images/${folder}/${f}`);
}
async function deleteFile(path) {
    const res = await fetch('/api/images/delete', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ path: '/' + normPath(path) }) });
    return res.ok;
}
const imageFiles = files => {
    const list = [...files].filter(f => FORMATS[f.type]);
    if (!list.length) toast('warning', 'Only PNG, JPG, WebP, GIF and BMP images can be added.');
    return list;
};
/** Measure an image once: is it a transparent cut-out, and a first-guess calibration. */
async function measureImg(img) {
    const a = await analyze(abs(img.path));
    if (!a) return null;
    const kind = isSprite(a) ? 'sp' : 'full';
    let changed = img.kind !== kind;
    img.kind = kind;
    if (kind === 'sp' && !img.cal) { img.cal = guessCal(a); changed = true; }
    if (changed) save();
    return a;
}
const measuring = new Set();
function measureAll(c) {
    const todo = c.imgs.filter(i => !i.kind && !measuring.has(i.id));
    if (!todo.length) return;
    todo.forEach(i => measuring.add(i.id));
    Promise.all(todo.map(measureImg)).then(() => { todo.forEach(i => measuring.delete(i.id)); if (P?.view === 'gallery') render(); pushScene(); });
}

async function addCharImages(c, files, outfit) {
    const list = imageFiles(files); if (!list.length) return;
    const added = [];
    for (const f of list) {
        try { added.push({ id: uid(), path: await upload(f, c.folder), outfit: outfit || null, look: {}, added: Date.now() }); }
        catch (e) { console.error('[Art Engine] upload failed', e); }
    }
    c.imgs.push(...added);
    await Promise.all(added.map(measureImg));
    save(); render(); pushScene();
    if (added.length) toast('success', `Added ${plural(added.length, 'image')} to ${c.name}${outfit ? ` · ${outfitName(c, outfit)}` : ''}.`);
    if (added.length < list.length) toast('error', `${plural(list.length - added.length, 'image')} could not be uploaded.`);
    const sprites = added.filter(i => i.kind === 'sp');
    if (S.calOnImport && sprites.length) queueCal(sprites.map(i => [c.id, i.id]));
}
async function addBackgrounds(files) {
    const list = imageFiles(files); if (!list.length) return;
    const added = [];
    for (const f of list) {
        try { added.push({ id: uid(), path: await upload(f, BG_FOLDER), name: niceName(f.name), horizon: null, added: Date.now() }); }
        catch (e) { console.error('[Art Engine] upload failed', e); }
    }
    S.bgs.push(...added);
    if (added.length && !S.bgs.some(b => b.id === S.scene.bg)) setBg(added[0].id);
    save(); render(); pushScene();
    if (added.length) toast('success', `Added ${plural(added.length, 'background')}. Name each one after its location so the AI can pick it later.`);
    if (added.length < list.length) toast('error', `${plural(list.length - added.length, 'image')} could not be uploaded.`);
}
const niceName = n => String(n || 'Background').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, s => s.toUpperCase()) || 'Background';
function setBg(id) {
    S.scene.bg = id; S.scene.fresh = false; S.scene.pos = {}; // hand placement belongs to a background
    save(); pushScene();
}

/* ---------- the window ---------- */

function openWindow(view) {
    if (!P) {
        P = { view: S.view || 'stage', tab: 'all', gview: 'grid', idx: 0, edit: false, sel: new Set(), bsel: new Set(), ssel: null, hzOn: false, min: false, calQ: [] };
        P.el = document.createElement('div'); P.el.className = 'ae-panel'; P.el.tabIndex = -1;
        P.bubble = document.createElement('button'); P.bubble.className = 'ae-bubble'; P.bubble.title = 'Open Art Engine';
        P.stageEl = document.createElement('div'); P.stageEl.className = 'ae-stage';
        P.stage = new Stage(P.stageEl, {
            interactive: true,
            emptyText: 'Pick a background below, and put a character with transparent art on the stage.',
            onSelect: key => { P.ssel = key; P.stage.scene.sel = key; P.stage.draw(false); updateDrawer(); P.el.querySelectorAll('.ae-castchip').forEach(x => x.classList.toggle('on', x.dataset.id === key)); },
            onMove: (key, pos) => { S.scene.pos[key] = pos; save(); pushScene(); },
            onHorizon: v => { const b = S.bgs.find(x => x.id === S.scene.bg); if (b) { b.horizon = v; save(); pushScene(); } },
        });
        document.body.append(P.el, P.bubble);
        wire();
        const L = S.layout || {};
        P.w = L.w || 640; P.h = L.h || 600; P.x = L.x ?? innerWidth - P.w - 24; P.y = L.y ?? 60; P.locked = !!L.locked;
    }
    if (view) P.view = S.view = view;
    P.min = false;
    render(); place(); front(); pushScene();
}
function closeWindow() { P.stage.destroy(); P.el.remove(); P.bubble.remove(); P = null; }
function front() { P.el.style.zIndex = P.bubble.style.zIndex = ++zTop; }
function place() {
    P.w = clamp(P.w, 340, innerWidth - 8); P.h = clamp(P.h, 300, innerHeight - 8);
    P.x = clamp(P.x, 4 - P.w + 80, innerWidth - 80); P.y = clamp(P.y, 4, innerHeight - 40);
    Object.assign(P.el.style, { left: P.x + 'px', top: P.y + 'px', width: P.w + 'px', height: P.h + 'px' });
    Object.assign(P.bubble.style, { left: clamp(P.x + P.w - 60, 4, innerWidth - 60) + 'px', top: P.y + 'px' });
    P.el.hidden = P.min; P.bubble.hidden = !P.min;
    P.el.classList.toggle('ae-locked', P.locked);
}
function saveLayout() { S.layout = { x: Math.round(P.x), y: Math.round(P.y), w: Math.round(P.w), h: Math.round(P.h), locked: P.locked }; save(); }

/* ---------- rendering ---------- */

function render() {
    if (!P) return;
    const views = [['stage', 'fa-image', 'Stage'], ['gallery', 'fa-user', 'Characters'], ['bgs', 'fa-mountain-sun', 'Backgrounds']];
    let html = `
    <div class="ae-head">
        <i class="fa-solid fa-palette ae-logo" aria-hidden="true"></i>
        <span class="ae-title">Art Engine</span>
        <div class="ae-views" role="tablist">${views.map(([v, ic, l]) => `<button class="ae-view${P.view === v ? ' on' : ''}" data-view="${v}" role="tab" aria-selected="${P.view === v}" title="${l}"><i class="fa-solid ${ic}"></i><span>${l}</span></button>`).join('')}</div>
        <span class="ae-sp"></span>
        <button class="ae-ib${popOpen() ? ' on' : ''}" data-a="popout" title="Pop out the stage into its own window (for a second monitor)"><i class="fa-solid fa-up-right-from-square"></i></button>
        <button class="ae-ib" data-a="lock" title="${P.locked ? 'Unlock position and size' : 'Lock position and size'}"><i class="fa-solid fa-${P.locked ? 'lock' : 'lock-open'}"></i></button>
        <button class="ae-ib" data-a="min" title="Minimize"><i class="fa-solid fa-minus"></i></button>
        <button class="ae-ib" data-a="close" title="Close"><i class="fa-solid fa-xmark"></i></button>
    </div>`;
    if (P.view === 'stage') html += stageView();
    else if (P.view === 'gallery') html += galleryView();
    else html += bgView();
    // an open dialog survives a refresh
    const keep = modalOpen() ? P.el.querySelector('.ae-modal') : null;
    P.el.innerHTML = html + '<div class="ae-modal" hidden></div><div class="ae-dropmask"></div>';
    if (keep) P.el.querySelector('.ae-modal').replaceWith(keep);
    if (P.view === 'stage') { P.el.querySelector('.ae-stageslot').replaceWith(P.stageEl); P.stage.showHorizon(P.hzOn); updateDrawer(true); }
    const bg = S.bgs.find(b => b.id === S.scene.bg);
    P.bubble.innerHTML = bg ? `<img src="${esc(abs(bg.path))}" alt="">` : '<i class="fa-solid fa-palette"></i>';
}

/* stage view */
function stageView() {
    const cast = S.scene.cast.filter(id => S.chars[id]);
    const off = charList().filter(c => !cast.includes(c.id));
    P.dropText = 'Drop backgrounds here (transparent art goes to the selected character)';
    return `<div class="ae-stagewrap"><div class="ae-stageslot"></div></div>
    <div class="ae-drawer" hidden></div>
    <div class="ae-foot ae-stagebar">
        <label class="ae-field" title="Background"><i class="fa-solid fa-mountain-sun"></i><select class="text_pole" data-a="setbg" aria-label="Background"><option value="">No background</option>${S.bgs.map(b => `<option value="${esc(b.id)}"${b.id === S.scene.bg ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
        ${S.ai.on ? `<button class="ae-ib${S.scene.lockBg ? ' on' : ''}" data-a="lockbg" title="${S.scene.lockBg ? 'Background pinned: the AI won\'t change it. Click to let it.' : 'The AI may change the background. Click to pin it.'}"><i class="fa-solid fa-thumbtack${S.scene.lockBg ? '' : '-slash'}"></i></button>` : ''}
        <span class="ae-cast">${cast.map(id => `<span class="ae-castchip${P.ssel === id ? ' on' : ''}" data-a="pick" data-id="${esc(id)}" title="Select ${esc(S.chars[id].name)}">${esc(S.chars[id].name)}<button class="ae-x" data-a="uncast" data-id="${esc(id)}" title="Take ${esc(S.chars[id].name)} off the stage" aria-label="Take ${esc(S.chars[id].name)} off the stage"><i class="fa-solid fa-xmark"></i></button></span>`).join('')}
        ${S.ai.on && openCast() ? `<button class="ae-ib${S.scene.lockCast ? ' on' : ''}" data-a="lockcast" title="${S.scene.lockCast ? 'Cast pinned: the AI won\'t bring characters in or take them off. Click to let it.' : 'The AI chooses who is on stage in this chat. Click to pin the cast.'}"><i class="fa-solid fa-users${S.scene.lockCast ? '' : '-slash'}"></i></button>` : ''}
        ${off.length ? `<select class="text_pole ae-addcast" data-a="addcast" aria-label="Put a character on the stage"><option value="">+ Character</option>${off.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>` : ''}</span>
        <span class="ae-sp"></span>
        <button class="ae-ib${P.hzOn ? ' on' : ''}" data-a="hz" title="Show and drag the horizon (eye level) for this background" ${S.scene.bg ? '' : 'disabled'}><i class="fa-solid fa-ruler-horizontal"></i></button>
        <button class="ae-ib" data-a="autoall" title="Auto: undo every hand adjustment on this stage"><i class="fa-solid fa-wand-magic-sparkles"></i></button>
    </div>`;
}
/** The adjust drawer for the selected character. Rebuilt only when its contents change, so sliders keep working mid-drag. */
function updateDrawer(force) {
    const d = P?.el.querySelector('.ae-drawer'); if (!d) return;
    const it = P.stage.items.find(i => i.key === P.ssel), c = S.chars[P.ssel];
    if (!it || !c) { d.hidden = true; d.innerHTML = ''; d.dataset.sig = ''; return; }
    const img = currentImg(c);
    const sig = [c.id, img.id, img.outfit, img.cal?.ok, c.outfits.length, c.imgs.length, S.scene.flip[c.id], S.scene.lockOutfit[c.id], S.ai.on].join('|');
    if (!force && d.dataset.sig === sig) {
        d.querySelectorAll('input[data-look]').forEach(inp => {
            if (inp === document.activeElement) return;
            const k = inp.dataset.look, v = Math.round(k === 'size' ? it.size : it[k]);
            inp.value = v; inp.nextElementSibling.textContent = v;
            inp.parentElement.classList.toggle('set', img.look?.[k] != null);
        });
        return;
    }
    d.dataset.sig = sig;
    const outfits = c.outfits.filter(o => c.imgs.some(i => i.outfit === o.id));
    const unsorted = c.imgs.some(i => !c.outfits.some(o => o.id === i.outfit));
    const inOutfit = c.imgs.filter(i => (i.outfit || null) === (img.outfit || null));
    d.hidden = false;
    d.innerHTML = `<div class="ae-drow">
        <b>${esc(c.name)}</b>
        ${outfits.length ? `<select class="text_pole" data-a="outfit" aria-label="Outfit">${outfits.map(o => `<option value="${esc(o.id)}"${o.id === img.outfit ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}${unsorted ? `<option value=""${!outfits.some(o => o.id === img.outfit) ? ' selected' : ''}>Unsorted</option>` : ''}</select>` : ''}
        ${S.ai.on && outfits.length ? `<button class="ae-ib${S.scene.lockOutfit[c.id] ? ' on' : ''}" data-a="lockoutfit" title="${S.scene.lockOutfit[c.id] ? 'Outfit pinned: the AI won\'t change it. Click to let it.' : 'The AI may change this outfit. Click to pin it.'}"><i class="fa-solid fa-thumbtack${S.scene.lockOutfit[c.id] ? '' : '-slash'}"></i></button>` : ''}
        ${inOutfit.length > 1 ? `<button class="ae-ib" data-a="imgprev" title="Previous image in this outfit"><i class="fa-solid fa-chevron-left"></i></button><span class="ae-mute">${inOutfit.indexOf(img) + 1}/${inOutfit.length}</span><button class="ae-ib" data-a="imgnext" title="Next image in this outfit"><i class="fa-solid fa-chevron-right"></i></button>` : ''}
        <span class="ae-sp"></span>
        <button class="ae-ib" data-a="calsel" title="Calibrate this image (head, eyes, feet, facing)"><i class="fa-solid fa-ruler-vertical"></i></button>
        <button class="ae-ib${S.scene.flip[c.id] != null ? ' on' : ''}" data-a="flip" title="Flip (turn the other way)"><i class="fa-solid fa-left-right"></i></button>
        <button class="ae-ib" data-a="resetsel" title="Auto: undo hand adjustments for ${esc(c.name)}"><i class="fa-solid fa-wand-magic-sparkles"></i></button>
        <button class="ae-ib" data-a="desel" title="Close"><i class="fa-solid fa-chevron-down"></i></button>
    </div>
    ${img.kind === 'sp' && !img.cal?.ok ? '<p class="ae-hint ae-warn"><i class="fa-solid fa-triangle-exclamation"></i> This image isn\'t calibrated yet, so its size is a guess. Click the ruler to calibrate it.</p>' : ''}
    <div class="ae-sliders">${SLIDERS.map(s => {
        const v = Math.round(s.k === 'size' ? it.size : it[s.k]), set = img.look?.[s.k] != null;
        return `<label class="${set ? 'set' : ''}" title="${set ? 'Set by hand' : 'Auto'}"><span>${s.label}</span><input type="range" min="${s.min}" max="${s.max}" value="${v}" data-look="${s.k}"><output>${v}</output></label>`;
    }).join('')}</div>`;
}

/* characters view */
function viewImages(c) {
    if (!c) return [];
    if (P.tab === 'all') return c.imgs;
    if (P.tab === 'none') return c.imgs.filter(i => !c.outfits.some(o => o.id === i.outfit));
    return c.imgs.filter(i => i.outfit === P.tab);
}
function galleryView() {
    let c = S.chars[S.gid];
    if (!c) { c = charList()[0]; S.gid = c?.id || null; }
    const opts = charList().map(x => `<option value="${esc(x.id)}"${x.id === S.gid ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
    let html = `<div class="ae-sub">
        <select class="text_pole ae-char" aria-label="Character">${c ? '' : '<option value="" selected>No characters yet</option>'}${opts}<option value="__new">+ Add new character</option></select>
        ${c ? charBadge(c) : ''}
        <span class="ae-sp"></span>
        ${c ? `<button class="menu_button ae-small" data-a="tostage" title="Put ${esc(c.name)} on the stage" ${S.scene.cast.includes(c.id) ? 'disabled' : ''}><i class="fa-solid fa-image"></i> ${S.scene.cast.includes(c.id) ? 'On stage' : 'Put on stage'}</button>` : ''}
    </div>`;
    if (!c) {
        P.dropText = 'Add a character first';
        return html + `<div class="ae-body ae-empty"><i class="fa-solid fa-user-plus"></i><p>Add your first character: a name, their height, and optionally a link to their character card.</p><button class="menu_button" data-a="newchar">Add new character</button></div>`;
    }
    measureAll(c);
    if (P.tab !== 'all' && P.tab !== 'none' && !c.outfits.some(o => o.id === P.tab)) P.tab = 'all';
    const unsorted = c.imgs.filter(i => !c.outfits.some(o => o.id === i.outfit)).length;
    if (P.tab === 'none' && !unsorted) P.tab = 'all';
    const tab = (id, name, n, extra = '') => `<button class="ae-tab${P.tab === id ? ' on' : ''}" data-tab="${esc(id)}" role="tab" aria-selected="${P.tab === id}">${esc(name)} <span class="ae-n">${n}</span>${extra}</button>`;
    html += `<div class="ae-tabs" role="tablist">
        ${tab('all', 'All', c.imgs.length)}
        ${c.outfits.map(o => tab(o.id, o.name, c.imgs.filter(i => i.outfit === o.id).length, P.edit ? ` <i class="fa-solid fa-pen ae-tabedit" data-a="editoutfit" data-id="${esc(o.id)}" title="Rename or delete this outfit"></i>` : '')).join('')}
        ${unsorted ? tab('none', 'Unsorted', unsorted) : ''}
        <button class="ae-tab ae-add" data-a="newoutfit" title="Add an outfit"><i class="fa-solid fa-plus"></i> Outfit</button>
    </div>`;
    const imgs = viewImages(c);
    const where = P.tab === 'all' || P.tab === 'none' ? c.name : `${c.name} · ${outfitName(c, P.tab)}`;
    P.dropText = `Drop to add images to ${where}`;
    if (!imgs.length) html += `<div class="ae-body ae-drop ae-empty"><i class="fa-solid fa-images"></i><p>Drop images here to add them to ${esc(where)}.<br><span class="ae-mute">Transparent PNG cut-outs work best: they're placed on top of your backgrounds.</span></p><label class="menu_button ae-file">Choose files<input type="file" accept="image/*" multiple data-kind="char"></label></div>`;
    else if (P.gview === 'viewer') html += viewer(c, imgs);
    else html += grid(c, imgs);
    return html + galleryFoot(c, imgs);
}
function charBadge(c) {
    const linked = c.avatar ? stChar(c.avatar) : null;
    const tip = `${c.avatar ? (linked ? `Linked to “${linked.name}”` : 'Linked card not found') : 'Not linked to a character card'} · ${c.height ? fmtH(c.height) : 'height not set'} · click for character settings`;
    return `<button class="ae-ib ae-link${c.avatar ? ' on' : ''}${c.avatar && !linked ? ' broken' : ''}" data-a="charset" title="${esc(tip)}"><i class="fa-solid fa-${c.avatar ? 'link' : 'gear'}"></i></button>`;
}
function badges(c, i) {
    return (i.id === currentImg(c)?.id ? '<span class="ae-badge cur" title="Shown on stage"><i class="fa-solid fa-star"></i></span>' : '')
        + (i.kind === 'full' ? '<span class="ae-badge" title="Not transparent: shown on its own, without a background">Full scene</span>' : '')
        + (i.kind === 'sp' && !i.cal?.ok ? '<span class="ae-badge warn">Calibrate</span>' : '');
}
function grid(c, imgs) {
    return `<div class="ae-body ae-drop ae-grid${P.edit ? ' editing' : ''}">${imgs.map((i, n) => `
        <button class="ae-thumb${P.sel.has(i.id) ? ' sel' : ''}${i.kind === 'sp' ? ' cut' : ''}" data-n="${n}" data-id="${esc(i.id)}" draggable="${P.edit}" title="${esc(outfitName(c, i.outfit))}">
            <img src="${esc(abs(i.path))}" alt="" loading="lazy" draggable="false">${badges(c, i)}
            ${P.edit ? '<span class="ae-check"><i class="fa-solid fa-check"></i></span>' : ''}
        </button>`).join('')}</div>`;
}
function viewer(c, imgs) {
    P.idx = clamp(P.idx, 0, imgs.length - 1);
    const i = imgs[P.idx], onStage = i.id === currentImg(c)?.id && S.scene.cast.includes(c.id);
    return `<div class="ae-body ae-drop ae-viewer">
        <div class="ae-main${i.kind === 'sp' ? ' cut' : ''}">
            <img src="${esc(abs(i.path))}" alt="" draggable="false" data-a="lightbox" title="Click for full size">
            ${imgs.length > 1 ? '<button class="ae-nav prev" data-a="prev" title="Previous (←)"><i class="fa-solid fa-chevron-left"></i></button><button class="ae-nav next" data-a="next" title="Next (→)"><i class="fa-solid fa-chevron-right"></i></button>' : ''}
            <button class="ae-ib ae-back" data-a="grid" title="Back to all images"><i class="fa-solid fa-table-cells-large"></i></button>
        </div>
        <div class="ae-vbar">
            <span class="ae-mute">${esc(outfitName(c, i.outfit))} · ${P.idx + 1} of ${imgs.length}</span><span class="ae-sp"></span>
            ${i.kind === 'sp' ? `<button class="menu_button ae-small" data-a="calimg" data-id="${esc(i.id)}"><i class="fa-solid fa-ruler-vertical"></i> ${i.cal?.ok ? 'Recalibrate' : 'Calibrate'}</button>` : ''}
            <button class="menu_button ae-small${onStage ? ' ae-primary' : ''}" data-a="showimg" data-id="${esc(i.id)}" ${onStage ? 'disabled' : ''}><i class="fa-solid fa-star"></i> ${onStage ? 'On stage' : 'Show on stage'}</button>
        </div>
        ${imgs.length > 1 ? `<div class="ae-strip">${imgs.map((x, n) => `<button class="ae-st${n === P.idx ? ' on' : ''}" data-n="${n}"><img src="${esc(abs(x.path))}" alt="" loading="lazy" draggable="false"></button>`).join('')}</div>` : ''}
    </div>`;
}
function galleryFoot(c, imgs) {
    if (P.edit) {
        const n = P.sel.size;
        return `<div class="ae-foot ae-editbar">
            <span>${n} selected</span>
            <button class="menu_button ae-small" data-a="selall">${n === imgs.length && n ? 'Select none' : 'Select all'}</button>
            <select class="text_pole" data-a="moveto" ${n ? '' : 'disabled'} aria-label="Move selected to outfit"><option value="">Move to…</option>${c.outfits.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}<option value="__none">Unsorted</option></select>
            <button class="menu_button ae-small ae-danger" data-a="remove" ${n ? '' : 'disabled'}><i class="fa-solid fa-trash"></i> Remove</button>
            <span class="ae-sp"></span>
            <button class="menu_button ae-small" data-a="edit">Done</button>
        </div>`;
    }
    return `<div class="ae-foot">
        <span>${plural(imgs.length, 'image')}</span><span class="ae-sp"></span>
        <label class="ae-ib ae-file" title="Add images from your computer"><i class="fa-solid fa-plus"></i><input type="file" accept="image/*" multiple data-kind="char"></label>
        <button class="ae-ib" data-a="import" title="Add images already in this character's gallery folder"><i class="fa-solid fa-folder-open"></i></button>
        <button class="menu_button ae-small" data-a="edit" ${c.imgs.length ? '' : 'disabled'}><i class="fa-solid fa-pen"></i> Edit</button>
    </div>`;
}

/* backgrounds view */
function bgView() {
    P.dropText = 'Drop to add backgrounds';
    let html = '<div class="ae-sub"><span class="ae-mute">Shared by every character. Name each one after its location (Beach, Gym, Great Hall).</span></div>';
    if (!S.bgs.length) html += `<div class="ae-body ae-drop ae-empty"><i class="fa-solid fa-mountain-sun"></i><p>Drop background images here.<br><span class="ae-mute">Scenes without people work best: characters are placed on top.</span></p><label class="menu_button ae-file">Choose files<input type="file" accept="image/*" multiple data-kind="bg"></label></div>`;
    else html += `<div class="ae-body ae-drop ae-bggrid${P.edit ? ' editing' : ''}">${S.bgs.map(b => `
        <button class="ae-bgtile${b.id === S.scene.bg ? ' cur' : ''}${P.bsel.has(b.id) ? ' sel' : ''}" data-bg="${esc(b.id)}" title="${P.edit ? 'Select' : 'Use on the stage'}">
            <span class="ae-bgimg"><img src="${esc(abs(b.path))}" alt="" loading="lazy" draggable="false">${b.horizon == null ? '' : '<span class="ae-badge" title="Horizon set"><i class="fa-solid fa-ruler-horizontal"></i></span>'}${P.edit ? '<span class="ae-check"><i class="fa-solid fa-check"></i></span>' : ''}</span>
            <span class="ae-bgname">${esc(b.name)}</span>
        </button>`).join('')}</div>`;
    if (P.edit) {
        const n = P.bsel.size;
        return html + `<div class="ae-foot ae-editbar"><span>${n} selected</span>
            <button class="menu_button ae-small" data-a="renamebg" ${n === 1 ? '' : 'disabled'}><i class="fa-solid fa-i-cursor"></i> Rename</button>
            <button class="menu_button ae-small ae-danger" data-a="removebg" ${n ? '' : 'disabled'}><i class="fa-solid fa-trash"></i> Remove</button>
            <span class="ae-sp"></span><button class="menu_button ae-small" data-a="edit">Done</button></div>`;
    }
    return html + `<div class="ae-foot"><span>${plural(S.bgs.length, 'background')}</span><span class="ae-sp"></span>
        <label class="ae-ib ae-file" title="Add backgrounds from your computer"><i class="fa-solid fa-plus"></i><input type="file" accept="image/*" multiple data-kind="bg"></label>
        <button class="ae-ib" data-a="importbg" title="Add images already in the ${BG_FOLDER} folder"><i class="fa-solid fa-folder-open"></i></button>
        <button class="menu_button ae-small" data-a="edit" ${S.bgs.length ? '' : 'disabled'}><i class="fa-solid fa-pen"></i> Edit</button></div>`;
}

/* ---------- events ---------- */

function wire() {
    const el = P.el;
    el.addEventListener('pointerdown', () => front());
    P.bubble.addEventListener('click', () => { P.min = false; place(); front(); });
    // move by dragging the header
    el.addEventListener('pointerdown', e => {
        if (!e.target.closest('.ae-head') || e.target.closest('button,select,input') || P.locked) return;
        e.preventDefault();
        const dx = e.clientX - P.x, dy = e.clientY - P.y;
        const move = ev => { P.x = ev.clientX - dx; P.y = ev.clientY - dy; place(); };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); saveLayout(); };
        addEventListener('pointermove', move); addEventListener('pointerup', up);
    });
    // resize with the corner grip (CSS resize), saved when it changes
    let rt = 0;
    new ResizeObserver(() => {
        if (!P || P.el.hidden || !P.el.offsetWidth) return;
        const w = P.el.offsetWidth, h = P.el.offsetHeight;
        if (Math.abs(w - P.w) < 2 && Math.abs(h - P.h) < 2) return;
        P.w = w; P.h = h;
        clearTimeout(rt); rt = setTimeout(saveLayout, 400);
    }).observe(el);

    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    el.addEventListener('input', onInput);
    el.addEventListener('keydown', e => {
        if (e.target.closest('input,select,textarea')) return;
        if (P.view === 'gallery' && P.gview === 'viewer' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { step(e.key === 'ArrowLeft' ? -1 : 1); e.preventDefault(); }
    });

    // dropping files from the computer
    let depth = 0;
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    const mask = on => { el.classList.toggle('ae-dropping', on); const m = el.querySelector('.ae-dropmask'); if (m) m.textContent = P.dropText || 'Drop images here'; };
    el.addEventListener('dragenter', e => { if (!hasFiles(e) || modalOpen()) return; e.preventDefault(); depth++; mask(true); });
    el.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; mask(false); } });
    el.addEventListener('dragover', e => {
        if (hasFiles(e) || e.dataTransfer?.types.includes('application/x-ae')) { e.preventDefault(); e.stopPropagation(); }
        const tab = e.target.closest('.ae-tab[data-tab]');
        el.querySelectorAll('.ae-tab.drop').forEach(t => t !== tab && t.classList.remove('drop'));
        if (tab && e.dataTransfer?.types.includes('application/x-ae') && tab.dataset.tab !== 'all') tab.classList.add('drop');
    });
    el.addEventListener('drop', e => {
        const moving = e.dataTransfer?.getData('application/x-ae');
        el.querySelectorAll('.ae-tab.drop').forEach(t => t.classList.remove('drop'));
        if (moving) {
            e.preventDefault(); e.stopPropagation();
            const tab = e.target.closest('.ae-tab[data-tab]');
            if (tab && tab.dataset.tab !== 'all') moveTo(JSON.parse(moving), tab.dataset.tab === 'none' ? '__none' : tab.dataset.tab);
            return;
        }
        if (!hasFiles(e)) return;
        e.preventDefault(); e.stopPropagation();
        depth = 0; mask(false);
        if (modalOpen()) return;
        dropFiles(e.dataTransfer.files);
    });
    // dragging thumbnails onto an outfit tab (edit mode)
    el.addEventListener('dragstart', e => {
        const t = e.target.closest('.ae-thumb');
        if (!t || !P.edit) return;
        const ids = P.sel.has(t.dataset.id) ? [...P.sel] : [t.dataset.id];
        e.dataTransfer.setData('application/x-ae', JSON.stringify(ids));
        e.dataTransfer.effectAllowed = 'move';
    });
}
async function dropFiles(files) {
    if (P.view === 'bgs') return addBackgrounds(files);
    if (P.view === 'gallery') {
        const c = S.chars[S.gid]; if (!c) { toast('info', 'Add a character first.'); return; }
        return addCharImages(c, files, P.tab !== 'all' && P.tab !== 'none' ? P.tab : null);
    }
    // stage: opaque images become backgrounds; transparent ones go to the selected character
    const list = imageFiles(files), bgs = [], cuts = [];
    for (const f of list) {
        const u = URL.createObjectURL(f), a = await analyze(u);
        URL.revokeObjectURL(u);
        (isSprite(a) ? cuts : bgs).push(f);
    }
    if (bgs.length) await addBackgrounds(bgs);
    if (cuts.length) {
        const c = S.chars[P.ssel] || S.chars[S.scene.cast[0]];
        if (!c) toast('info', 'Transparent images belong to a character. Open Characters and drop them there.');
        else await addCharImages(c, cuts, currentImg(c)?.outfit || null);
    }
}

function step(d) {
    const n = viewImages(S.chars[S.gid]).length;
    if (!n) return;
    P.idx = (P.idx + d + n) % n; render();
}
function cycleImg(c, d) {
    const img = currentImg(c);
    const list = c.imgs.filter(i => (i.outfit || null) === (img.outfit || null));
    c.cur = list[(list.indexOf(img) + d + list.length) % list.length].id;
    save(); pushScene();
}

function onInput(e) {
    const t = e.target;
    if (!t.dataset.look) return;
    const c = S.chars[P.ssel], img = c && currentImg(c); if (!img) return;
    img.look[t.dataset.look] = +t.value;
    t.nextElementSibling.textContent = t.value; t.parentElement.classList.add('set');
    save(); pushScene();
}
function onChange(e) {
    const t = e.target, a = t.dataset.a;
    if (t.classList.contains('ae-char')) {
        if (t.value === '__new') { t.value = S.gid || ''; charForm(); return; }
        S.gid = t.value; P.tab = 'all'; P.gview = 'grid'; P.edit = false; P.sel.clear(); save(); render(); return;
    }
    if (t.type === 'file' && t.files?.length) {
        const files = [...t.files]; t.value = '';
        if (t.dataset.kind === 'bg') addBackgrounds(files); else dropFiles(files);
        return;
    }
    if (a === 'setbg') { setBg(t.value || null); render(); return; }
    if (a === 'addcast' && t.value) { addToStage(t.value); return; }
    if (a === 'outfit') {
        const c = S.chars[P.ssel]; if (!c) return;
        const match = i => (c.outfits.some(o => o.id === i.outfit) ? i.outfit : '') === t.value;
        const first = c.imgs.find(i => match(i) && i.kind !== 'full') || c.imgs.find(match);
        if (first) { c.cur = first.id; save(); pushScene(); }
        return;
    }
    if (a === 'moveto' && t.value) moveTo([...P.sel], t.value);
}
function addToStage(cid) {
    if (!S.scene.cast.includes(cid)) S.scene.cast.push(cid);
    S.scene.pos = {}; // the group is laid out again
    save(); render(); pushScene();
}

function onClick(e) {
    const t = e.target.closest('[data-a],[data-view],[data-tab],[data-bg],.ae-thumb,.ae-st');
    if (!t || t.closest('.ae-modal')) return;
    const a = t.dataset.a, c = S.chars[S.gid];
    if (t.dataset.view) { P.view = S.view = t.dataset.view; P.edit = false; P.sel.clear(); P.bsel.clear(); save(); render(); pushScene(); return; }
    if (a === 'editoutfit') { e.stopPropagation(); outfitForm(c, c.outfits.find(o => o.id === t.dataset.id)); return; }
    if (t.dataset.tab) { P.tab = t.dataset.tab; P.idx = 0; P.sel.clear(); P.gview = viewImages(c).length === 1 ? 'viewer' : 'grid'; render(); return; }
    if (t.dataset.bg) {
        const id = t.dataset.bg;
        if (P.edit) { P.bsel.has(id) ? P.bsel.delete(id) : P.bsel.add(id); render(); }
        else { setBg(id); render(); toast('success', `Stage background: ${S.bgs.find(b => b.id === id)?.name}.`); }
        return;
    }
    if (t.classList.contains('ae-thumb')) {
        if (P.edit) { const id = t.dataset.id; P.sel.has(id) ? P.sel.delete(id) : P.sel.add(id); render(); }
        else { P.idx = +t.dataset.n; P.gview = 'viewer'; render(); P.el.focus(); }
        return;
    }
    if (t.classList.contains('ae-st')) { P.idx = +t.dataset.n; render(); return; }
    const sel = S.chars[P.ssel];
    switch (a) {
        case 'close': closeWindow(); break;
        case 'min': P.min = true; place(); break;
        case 'lock': P.locked = !P.locked; saveLayout(); place(); render(); break;
        case 'popout': popOut(); break;
        case 'newchar': charForm(); break;
        case 'charset': charForm(c); break;
        case 'tostage': addToStage(c.id); toast('success', `${c.name} is on the stage.`); break;
        case 'newoutfit': outfitForm(c); break;
        case 'prev': step(-1); break;
        case 'next': step(1); break;
        case 'grid': P.gview = 'grid'; render(); break;
        case 'lightbox': lightbox(viewImages(c), P.idx, n => { P.idx = n; render(); }); break;
        case 'showimg':
            c.cur = t.dataset.id;
            if (!S.scene.cast.includes(c.id)) { S.scene.cast.push(c.id); S.scene.pos = {}; }
            save(); render(); pushScene(); break;
        case 'calimg': queueCal([[c.id, t.dataset.id]]); break;
        case 'edit': P.edit = !P.edit; P.sel.clear(); P.bsel.clear(); if (P.edit) P.gview = 'grid'; render(); break;
        case 'selall': {
            const imgs = viewImages(c);
            if (P.sel.size === imgs.length) P.sel.clear(); else imgs.forEach(i => P.sel.add(i.id));
            render(); break;
        }
        case 'remove': removeForm(c); break;
        case 'import': importFolder(c); break;
        case 'importbg': importBgFolder(); break;
        case 'renamebg': bgForm(S.bgs.find(b => P.bsel.has(b.id))); break;
        case 'removebg': removeBgForm(); break;
        // stage
        case 'pick': P.stage.opt.onSelect(t.dataset.id); break;
        case 'uncast':
            e.stopPropagation();
            S.scene.cast = S.scene.cast.filter(x => x !== t.dataset.id); S.scene.pos = {};
            if (P.ssel === t.dataset.id) P.ssel = null;
            save(); render(); pushScene(); break;
        case 'hz':
            P.hzOn = !P.hzOn; P.stage.showHorizon(P.hzOn); t.classList.toggle('on', P.hzOn);
            if (P.hzOn && S.bgs.find(b => b.id === S.scene.bg)?.horizon == null) toast('info', 'Drag the dashed line to the background\'s eye level: the horizon, or the height of a standing person\'s eyes.');
            break;
        case 'autoall':
            S.scene.pos = {}; S.scene.flip = {};
            for (const id of S.scene.cast) { const img = S.chars[id] && currentImg(S.chars[id]); if (img) img.look = {}; }
            save(); pushScene(); updateDrawer(true); break;
        case 'resetsel': if (sel) { delete S.scene.pos[sel.id]; delete S.scene.flip[sel.id]; currentImg(sel).look = {}; save(); pushScene(); } break;
        case 'flip': if (sel) { const it = P.stage.items.find(i => i.key === sel.id); S.scene.flip[sel.id] = !it?.flipped; save(); pushScene(); } break;
        case 'calsel': if (sel) queueCal([[sel.id, currentImg(sel).id]]); break;
        case 'lockbg': S.scene.lockBg = !S.scene.lockBg; save(); render(); break;
        case 'lockcast': S.scene.lockCast = !S.scene.lockCast; save(); render(); break;
        case 'lockoutfit': if (sel) { S.scene.lockOutfit[sel.id] = !S.scene.lockOutfit[sel.id]; if (!S.scene.lockOutfit[sel.id]) delete S.scene.lockOutfit[sel.id]; save(); updateDrawer(true); } break;
        case 'imgprev': if (sel) cycleImg(sel, -1); break;
        case 'imgnext': if (sel) cycleImg(sel, 1); break;
        case 'desel': P.stage.opt.onSelect(null); break;
    }
}

function moveTo(ids, outfitId) {
    const c = S.chars[S.gid]; if (!c) return;
    const target = outfitId === '__none' ? null : outfitId;
    let n = 0;
    for (const i of c.imgs) if (ids.includes(i.id)) { i.outfit = target; n++; }
    P.sel.clear(); save(); render(); pushScene();
    toast('success', `Moved ${plural(n, 'image')} to ${target ? outfitName(c, target) : 'Unsorted'}.`);
}

/* ---------- dialogs (inside the window) ---------- */

function modal(title, bodyHtml, buttons, opt = {}) {
    const m = P.el.querySelector('.ae-modal');
    m.innerHTML = `<form class="ae-dialog${opt.wide ? ' wide' : ''}" role="dialog" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${bodyHtml}<div class="ae-dbtns">${buttons.map((b, n) => `<button type="${b.primary ? 'submit' : 'button'}" class="menu_button${b.primary ? ' ae-primary' : ''}${b.danger ? ' ae-danger' : ''}" data-b="${n}">${esc(b.label)}</button>`).join('')}</div></form>`;
    m.hidden = false;
    const f = m.querySelector('form');
    const close = () => { m.hidden = true; m.innerHTML = ''; };
    f.addEventListener('submit', e => { e.preventDefault(); const b = buttons.find(x => x.primary); if (b && b.act(f) !== false) close(); });
    f.addEventListener('click', e => {
        const i = e.target.closest('[data-b]')?.dataset.b; if (i == null) return;
        const b = buttons[+i]; if (b.primary) return;
        if (!b.act || b.act(f) !== false) close();
    });
    f.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); opt.onEsc?.(); } });
    if (!opt.noFocus) f.querySelector('input:not([type=checkbox]):not([type=radio]),select')?.focus();
    return f;
}
const field = (f, n) => f.querySelector(`[name="${n}"]`);
const modalOpen = () => !!P && !P.el.querySelector('.ae-modal')?.hidden && !!P.el.querySelector('.ae-modal');

function charForm(c) {
    const cards = [...ctx().characters].filter(x => x?.avatar).sort((a, b) => a.name.localeCompare(b.name));
    const cur = ctx().characterId != null ? ctx().characters[ctx().characterId] : null;
    const linkVal = c ? c.avatar || '' : cur?.avatar || '';
    const f = modal(c ? `Character settings: ${c.name}` : 'Add new character', `
        <label>Name<input class="text_pole" name="name" required value="${esc(c?.name ?? cur?.name ?? '')}" autocomplete="off"></label>
        <label>Height<input class="text_pole" name="height" value="${esc(c?.height ? `${Math.round(c.height)} cm` : '')}" placeholder="e.g. 5'6&quot; or 168 cm" autocomplete="off"><span class="ae-hint ae-hout"></span></label>
        <label>Link to a character card<select class="text_pole" name="link"><option value="">Not linked</option>${cards.map(x => `<option value="${esc(x.avatar)}"${x.avatar === linkVal ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <p class="ae-hint">When linked, this character goes on the stage by themselves whenever their chat (or a group chat they're in) opens.</p>
        <p class="ae-hint ae-folder"></p>`,
        [
            ...(c ? [{ label: 'Delete', danger: true, act: () => { setTimeout(() => deleteChar(c)); } }] : []),
            { label: 'Cancel' },
            {
                label: c ? 'Save' : 'Add character', primary: true, act: f => {
                    const name = field(f, 'name').value.trim();
                    if (!name) { field(f, 'name').focus(); return false; }
                    const hs = field(f, 'height').value.trim(), hv = parseH(hs);
                    if (hs && !validH(hv)) { field(f, 'height').focus(); return false; }
                    const avatar = field(f, 'link').value || null, height = hs ? hv : null;
                    if (c) Object.assign(c, { name, avatar, height });
                    else {
                        const n = { id: uid(), name, avatar, height, folder: galleryFolder(avatar, name), outfits: [], imgs: [], cur: null, created: Date.now() };
                        S.chars[n.id] = n; S.gid = n.id; P.tab = 'all'; P.gview = 'grid'; P.view = S.view = 'gallery';
                        // a linked character in the open chat goes straight on stage
                        if (avatar && S.followChat && chatAvatars().includes(avatar) && !S.scene.cast.includes(n.id)) S.scene.cast.push(n.id);
                    }
                    save(); render(); pushScene();
                },
            },
        ]);
    const info = () => {
        const fol = c ? c.folder : galleryFolder(field(f, 'link').value, field(f, 'name').value.trim() || 'the character name');
        f.querySelector('.ae-folder').textContent = `Images are stored in user/images/${fol}${c ? '' : ', the same folder SillyTavern\'s gallery uses'}.`;
        const hs = field(f, 'height').value.trim(), hv = parseH(hs);
        f.querySelector('.ae-hout').textContent = hs ? (validH(hv) ? '= ' + fmtH(hv) : 'Try 5\'6" or 168 cm') : `Sizes characters next to each other on the stage. Blank uses ${fmtH(DEFAULT_HEIGHT)}.`;
    };
    f.addEventListener('input', info);
    field(f, 'link').addEventListener('change', () => { if (!c && !field(f, 'name').value.trim()) field(f, 'name').value = stChar(field(f, 'link').value)?.name || ''; info(); });
    info();
}
function deleteChar(c) {
    modal(`Delete ${c.name} from Art Engine?`, `<p>This removes the character and their outfits from Art Engine. The image files stay in <b>user/images/${esc(c.folder)}</b>, so you can import them again later.</p>`, [
        { label: 'Cancel' },
        {
            label: 'Delete', primary: true, danger: true, act: () => {
                delete S.chars[c.id];
                S.scene.cast = S.scene.cast.filter(x => x !== c.id); delete S.scene.pos[c.id]; delete S.scene.flip[c.id];
                if (S.gid === c.id) S.gid = charList()[0]?.id || null;
                if (P.ssel === c.id) P.ssel = null;
                save(); render(); pushScene();
            },
        },
    ]);
}
function outfitForm(c, o) {
    modal(o ? `Outfit: ${o.name}` : 'Add an outfit', `
        <label>Outfit name<input class="text_pole" name="name" required value="${esc(o?.name || '')}" placeholder="e.g. Workout, Swimsuit, Casual, Armor" autocomplete="off"></label>
        <p class="ae-hint">${o ? 'Deleting an outfit keeps its images: they move to Unsorted.' : 'Images dropped into this tab belong to the outfit.'}</p>`,
        [
            ...(o ? [{ label: 'Delete', danger: true, act: () => { c.outfits = c.outfits.filter(x => x !== o); for (const i of c.imgs) if (i.outfit === o.id) i.outfit = null; if (P.tab === o.id) P.tab = 'all'; save(); render(); pushScene(); } }] : []),
            { label: 'Cancel' },
            {
                label: o ? 'Save' : 'Add outfit', primary: true, act: f => {
                    const name = field(f, 'name').value.trim();
                    if (!name) { field(f, 'name').focus(); return false; }
                    if (c.outfits.some(x => x !== o && x.name.toLowerCase() === name.toLowerCase())) { toast('warning', `${c.name} already has an outfit called ${name}.`); return false; }
                    if (o) o.name = name;
                    else { const n = { id: uid(), name }; c.outfits.push(n); P.tab = n.id; P.gview = 'grid'; }
                    save(); render(); pushScene();
                },
            },
        ]);
}
function removeForm(c) {
    const imgs = c.imgs.filter(i => P.sel.has(i.id));
    modal(`Remove ${plural(imgs.length, 'image')}?`, `
        <p>They'll be removed from ${esc(c.name)}'s Art Engine gallery.</p>
        <label class="checkbox_label"><input type="checkbox" name="files"> Also delete the image files from SillyTavern (this can't be undone)</label>`,
        [
            { label: 'Cancel' },
            {
                label: 'Remove', primary: true, danger: true, act: f => {
                    const del = field(f, 'files').checked, ids = new Set(imgs.map(i => i.id));
                    c.imgs = c.imgs.filter(i => !ids.has(i.id));
                    if (ids.has(c.cur)) c.cur = null;
                    P.sel.clear(); if (!c.imgs.length) P.edit = false;
                    save(); render(); pushScene();
                    if (del) deleteFiles(imgs.map(i => i.path));
                },
            },
        ]);
}
function deleteFiles(paths) {
    Promise.all(paths.map(deleteFile)).then(r => {
        const bad = r.filter(x => !x).length;
        bad ? toast('error', `${plural(bad, 'file')} could not be deleted.`) : toast('success', `Deleted ${plural(r.length, 'file')}.`);
    });
}
function bgForm(b) {
    if (!b) return;
    modal('Rename background', `<label>Location name<input class="text_pole" name="name" required value="${esc(b.name)}" autocomplete="off"></label><p class="ae-hint">The AI will pick backgrounds by this name later, so name it after the place (Beach, Gym, Library).</p>`, [
        { label: 'Cancel' },
        { label: 'Save', primary: true, act: f => { const n = field(f, 'name').value.trim(); if (!n) return false; b.name = n; P.bsel.clear(); save(); render(); } },
    ]);
}
function removeBgForm() {
    const list = S.bgs.filter(b => P.bsel.has(b.id));
    modal(`Remove ${plural(list.length, 'background')}?`, `<label class="checkbox_label"><input type="checkbox" name="files"> Also delete the image files from SillyTavern (this can't be undone)</label>`, [
        { label: 'Cancel' },
        {
            label: 'Remove', primary: true, danger: true, act: f => {
                const del = field(f, 'files').checked;
                S.bgs = S.bgs.filter(b => !P.bsel.has(b.id));
                if (!S.bgs.some(b => b.id === S.scene.bg)) S.scene.bg = null;
                P.bsel.clear(); if (!S.bgs.length) P.edit = false;
                save(); render(); pushScene();
                if (del) deleteFiles(list.map(b => b.path));
            },
        },
    ]);
}
async function importFolder(c) {
    let files;
    try { files = await listFolder(c.folder); } catch (e) { console.error(e); toast('error', 'Could not read the gallery folder.'); return; }
    const have = new Set(c.imgs.map(i => i.path));
    const fresh = files.filter(f => !have.has(f));
    if (!fresh.length) { toast('info', `Every image in user/images/${c.folder} is already in Art Engine.`); return; }
    const outfit = P.tab !== 'all' && P.tab !== 'none' ? P.tab : null;
    modal(`Add ${plural(fresh.length, 'image')} from the gallery folder?`, `
        <p>Found in <b>user/images/${esc(c.folder)}</b> and not yet in Art Engine.</p>
        <div class="ae-preview">${fresh.slice(0, 12).map(f => `<img src="${esc(abs(f))}" alt="" loading="lazy">`).join('')}${fresh.length > 12 ? `<span>+${fresh.length - 12}</span>` : ''}</div>
        <p class="ae-hint">They'll go into ${esc(outfit ? outfitName(c, outfit) : 'Unsorted')}.</p>`,
        [
            { label: 'Cancel' },
            {
                label: 'Add images', primary: true, act: () => {
                    const added = fresh.map(p => ({ id: uid(), path: p, outfit, look: {}, added: Date.now() }));
                    c.imgs.push(...added); save(); render();
                    Promise.all(added.map(measureImg)).then(() => {
                        render(); pushScene();
                        const sprites = added.filter(i => i.kind === 'sp');
                        if (S.calOnImport && sprites.length) queueCal(sprites.map(i => [c.id, i.id]));
                    });
                    toast('success', `Added ${plural(added.length, 'image')}.`);
                },
            },
        ]);
}
async function importBgFolder() {
    let files;
    try { files = await listFolder(BG_FOLDER); } catch { files = []; }
    const have = new Set(S.bgs.map(b => b.path));
    const fresh = files.filter(f => !have.has(f));
    if (!fresh.length) { toast('info', `No new images in user/images/${BG_FOLDER}.`); return; }
    for (const p of fresh) S.bgs.push({ id: uid(), path: p, name: niceName(p.split('/').pop()), horizon: null, added: Date.now() });
    save(); render(); toast('success', `Added ${plural(fresh.length, 'background')}.`);
}

/* ---------- calibration: head, eyes, feet, facing ---------- */

function queueCal(pairs) {
    if (!P) openWindow();
    P.calQ.push(...pairs);
    if (!modalOpen()) nextCal();
}
function nextCal() {
    const next = P?.calQ.shift();
    if (next) openCal(...next);
}
async function openCal(cid, iid) {
    const c = S.chars[cid], img = c?.imgs.find(i => i.id === iid);
    if (!img) return nextCal();
    const a = await analyze(abs(img.path));
    if (!a || !P) return nextCal();
    const D = { ...(img.cal?.top != null ? img.cal : guessCal(a)) };
    const more = P.calQ.length;
    const f = modal(`Calibrate: ${c.name}`, `
        <p class="ae-hint">Drag the lines to the top of the head, the eyes and the soles of the feet. This sizes ${esc(c.name)} correctly next to other characters and the background.${more ? ` <b>${more} more after this.</b>` : ''}</p>
        <div class="ae-cal"><div class="ae-calimg">
            <img src="${esc(abs(img.path))}" alt="" draggable="false">
            <div class="ae-ruler"></div>
            <div class="ae-ln" data-l="top" tabindex="0" role="slider" aria-label="Top of head"><span>Top of head</span></div>
            <div class="ae-ln" data-l="eyes" tabindex="0" role="slider" aria-label="Eyes"><span>Eyes</span></div>
            <div class="ae-ln" data-l="feet" tabindex="0" role="slider" aria-label="Feet"><span>Feet</span></div>
        </div></div>
        <p class="ae-hint ae-calread"></p>
        <label class="checkbox_label"><input type="checkbox" name="nofeet"${D.feet == null ? ' checked' : ''}> Feet aren't in this image</label>
        <div class="ae-facing"><span>Facing</span>${['left', 'front', 'right'].map(v => `<label><input type="radio" name="facing" value="${v}"${(D.facing || 'front') === v ? ' checked' : ''}> ${v[0].toUpperCase() + v.slice(1)}</label>`).join('')}</div>
        <label class="checkbox_label"><input type="checkbox" name="noflip"${D.noflip ? ' checked' : ''}> Never flip this image (text, a one-sided detail)</label>`,
        [
            { label: 'Skip', act: () => { setTimeout(nextCal); } },
            {
                label: more ? 'Save and next' : 'Save', primary: true, act: f => {
                    img.cal = { top: D.top, eyes: D.eyes, feet: field(f, 'nofeet').checked ? null : D.feet, facing: f.querySelector('[name=facing]:checked')?.value || 'front', noflip: field(f, 'noflip').checked, ok: true };
                    save(); setTimeout(() => { render(); pushScene(); nextCal(); });
                },
            },
        ], { wide: true, noFocus: true, onEsc: () => { if (P) P.calQ = []; } });
    const box = f.querySelector('.ae-calimg'), pic = box.querySelector('img');
    const draw = () => {
        const nofeet = field(f, 'nofeet').checked;
        const set = (l, v) => { const e = box.querySelector(`.ae-ln[data-l=${l}]`); e.style.top = (v * 100) + '%'; e.setAttribute('aria-valuenow', Math.round(v * 100)); };
        set('top', D.top); set('eyes', D.eyes);
        box.querySelector('.ae-ln[data-l=feet]').style.display = nofeet ? 'none' : '';
        if (!nofeet) set('feet', D.feet);
        const head = Math.max(.005, 2 * (D.eyes - D.top));
        let t = `<div class="ae-tick" style="top:${D.top * 100}%"><b>0</b></div>`;
        for (let k = 1; k <= 10; k++) { const v = D.top + k * head; if (v > 1.001) break; t += `<div class="ae-tick${nofeet ? ' est' : ''}" style="top:${v * 100}%"><b>${k}</b></div>`; }
        box.querySelector('.ae-ruler').innerHTML = t;
        const R = f.querySelector('.ae-calread');
        if (nofeet) {
            const below = D.top + head * HEADS - 1;
            R.innerHTML = below < 0
                ? `Head is <b>${(head * 100).toFixed(1)}%</b> of the image, so at ${HEADS} heads tall the feet would land <b>inside</b> the image. Check the eye line, or untick "Feet aren't in this image".`
                : `Head is <b>${(head * 100).toFixed(1)}%</b> of the image. Feet are estimated at ${HEADS} heads, <b>${(below * 100).toFixed(0)}%</b> of the image below the bottom edge. On stage this image stands closer to the camera so the cut edge stays out of frame.`;
        } else {
            const hd = (D.feet - D.top) / head;
            const note = hd < 4.5 ? 'very stylized (chibi range)' : hd < 6.5 ? 'stylized proportions' : hd < 8.5 ? 'realistic adult proportions' : 'unusually long: check the eye line';
            R.innerHTML = `Body is <b>${hd.toFixed(1)} heads</b> tall: ${note}. Realistic adults are about 7–8 heads.`;
        }
    };
    const moveLine = (l, v) => {
        v = clamp(v, 0, 1);
        if (l === 'top') D.top = clamp(v, 0, D.eyes - .005);
        else if (l === 'eyes') D.eyes = clamp(v, D.top + .005, (D.feet ?? 1) - .03);
        else D.feet = clamp(v, D.eyes + .03, 1);
        draw();
    };
    box.addEventListener('pointerdown', e => {
        const ln = e.target.closest('.ae-ln'); if (!ln) return; e.preventDefault();
        ln.setPointerCapture(e.pointerId);
        const mv = ev => { const R = pic.getBoundingClientRect(); moveLine(ln.dataset.l, (ev.clientY - R.top) / R.height); };
        const up = () => { ln.removeEventListener('pointermove', mv); ln.removeEventListener('pointerup', up); ln.removeEventListener('pointercancel', up); };
        ln.addEventListener('pointermove', mv); ln.addEventListener('pointerup', up); ln.addEventListener('pointercancel', up);
    });
    box.addEventListener('keydown', e => {
        const ln = e.target.closest('.ae-ln'); if (!ln || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return; e.preventDefault();
        moveLine(ln.dataset.l, D[ln.dataset.l] + (e.key === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? .02 : .003));
    });
    field(f, 'nofeet').addEventListener('change', e => {
        if (e.target.checked) D.feet = null;
        else { const head = 2 * (D.eyes - D.top); D.feet = clamp(D.top + head * HEADS, D.eyes + .05, .99); }
        draw();
    });
    draw();
}

/* ---------- full-size view ---------- */

function lightbox(imgs, start, onClose) {
    let n = start;
    const box = document.createElement('div');
    box.className = 'ae-lightbox'; box.tabIndex = -1;
    const draw = () => {
        box.innerHTML = `<img src="${esc(abs(imgs[n].path))}" alt="">
            <div class="ae-lbcap">${n + 1} / ${imgs.length}</div>
            <button class="ae-ib ae-lbx" data-x="close" title="Close (Esc)"><i class="fa-solid fa-xmark"></i></button>
            ${imgs.length > 1 ? '<button class="ae-nav prev" data-x="-1" title="Previous"><i class="fa-solid fa-chevron-left"></i></button><button class="ae-nav next" data-x="1" title="Next"><i class="fa-solid fa-chevron-right"></i></button>' : ''}`;
    };
    const go = d => { n = (n + d + imgs.length) % imgs.length; draw(); };
    const close = () => { box.remove(); onClose(n); };
    box.addEventListener('click', e => {
        const x = e.target.closest('[data-x]')?.dataset.x;
        if (x === 'close' || (!x && e.target === box)) close(); else if (x) go(+x);
    });
    box.addEventListener('keydown', e => {
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft') go(-1);
        else if (e.key === 'ArrowRight') go(1);
    });
    draw();
    document.body.append(box);
    box.style.zIndex = ++zTop + 10;
    box.focus();
}

/* ---------- the AI picks the scene ----------
   'tag' mode (default): an instruction goes into every reply's prompt, and the AI ends its reply with
       [scene: Beach | Fleur: Swimsuit]. Art Engine reads that line, removes it from the message, and applies it.
   'call' mode: after each reply, one separate short request asks only for that line.
   Either way the pick is stored on the message (per swipe), so swiping or reopening the chat brings that scene back.
   Stickiness: names that don't match anything are ignored, and the same outfit keeps the image already shown. */

const PROMPT_KEY = 'art_engine_scene';
const TAG_RE = /\[\s*scene\s*:([^\]\n]*)\]/gi;

/** What the AI may choose from: unlocked backgrounds, and outfits (with images) of unlocked characters on stage. */
function aiOptions() {
    const curBg = S.bgs.find(b => b.id === S.scene.bg);
    const bgs = S.scene.lockBg || !S.bgs.length || (S.bgs.length === 1 && curBg) ? [] : S.bgs;
    // open cast: who's present is a choice too, from everyone not fixed to the chat
    const fixed = fixedIds();
    const pool = openCast() && !S.scene.lockCast ? roster().filter(c => !fixed.includes(c.id)) : [];
    const people = [...new Set([...S.scene.cast, ...pool.map(c => c.id)])].map(id => S.chars[id]).filter(Boolean);
    const outfitsOf = c => S.scene.lockOutfit[c.id] ? [] : c.outfits.filter(o => c.imgs.some(i => i.outfit === o.id));
    const chars = people.map(c => ({ c, outfits: outfitsOf(c) })).filter(x => x.outfits.length > 1);
    return { bgs, chars, curBg, pool, people, outfitsOf };
}
function aiInstruction(forCall) {
    const { bgs, chars, curBg, pool, outfitsOf } = aiOptions();
    const open = pool.length > 0;
    if (!bgs.length && !chars.length && !open) return '';
    const lines = ['[Scene art: an image of the scene is shown next to the chat.]'];
    if (bgs.length) lines.push(`Available backgrounds (locations): ${bgs.map(b => b.name).join(', ')}.`);
    const curOutfit = c => c.outfits.find(x => x.id === currentImg(c)?.outfit)?.name;
    const onStage = S.scene.cast.map(id => S.chars[id]).filter(Boolean);
    if (open) {
        // characters the art can show; the AI says who is present
        const fixed = fixedIds();
        lines.push(`Characters the art can show: ${pool.map(c => { const o = outfitsOf(c); return o.length > 1 ? `${c.name} (outfits: ${o.map(x => x.name).join(', ')})` : c.name; }).join('; ')}.`);
        for (const { c, outfits } of chars) if (fixed.includes(c.id)) lines.push(`${c.name}'s outfits: ${outfits.map(o => o.name).join(', ')}.`);
    } else for (const { c, outfits } of chars) lines.push(`${c.name}'s outfits: ${outfits.map(o => o.name).join(', ')}.`);
    const cur = [
        bgs.length && curBg && !S.scene.fresh ? `background ${curBg.name}` : '',
        open ? `present: ${onStage.length ? onStage.map(c => c.name).join(', ') : 'none of them'}` : '',
        ...chars.filter(({ c }) => !S.scene.fresh && S.scene.cast.includes(c.id)).map(({ c }) => curOutfit(c) ? `${c.name}: ${curOutfit(c)}` : ''),
    ].filter(Boolean);
    if (cur.length) lines.push(`Currently shown: ${cur.join('; ')}.`);
    const fmt = open
        ? `[scene: ${[bgs.length ? '<background>' : '', 'cast: <names of those listed characters present in the scene, comma-separated, or none>', chars.length ? '<Name>: <outfit> for each present character who has outfits' : ''].filter(Boolean).join(' | ')}]`
        : `[scene: ${[bgs.length ? '<background>' : '', ...chars.map(({ c }) => `${c.name}: <outfit>`)].filter(Boolean).join(' | ')}]`;
    lines.push(forCall
        ? `Based on the story so far, especially the latest message, reply with only this one line and nothing else:\n${fmt}`
        : `At the very end of your reply, on a line of its own, add:\n${fmt}\nThat line is hidden from the reader. Never mention it or the scene art otherwise.`);
    lines.push(S.scene.fresh ? 'Use only the names listed above. Nothing has been chosen yet, so pick whatever fits the story best.' : `Use only the names listed above. Keep the current choices unless the story has clearly moved to another place,${open ? ' someone has clearly arrived or left,' : ''} or a character has clearly changed clothes.`);
    return lines.join('\n');
}
function setInjection(on) {
    const text = on && S.ai.on && S.ai.mode === 'tag' ? aiInstruction(false) : '';
    ctx().setExtensionPrompt(PROMPT_KEY, text, 1 /* in chat */, S.ai.depth ?? 1, false, 0 /* system */);
}

const norm = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function lev(a, b) {
    const d = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let prev = d[0]; d[0] = i;
        for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
    }
    return d[b.length];
}
/** Exact name, then a clear prefix ("Fleur" for "Fleur Delacour"), then a near-miss typo. Otherwise nothing. */
function bestMatch(name, list, key) {
    const n = norm(name); if (!n) return null;
    let hit = list.find(x => norm(key(x)) === n);
    if (!hit) {
        const pre = list.filter(x => { const k = norm(key(x)); return Math.min(k.length, n.length) >= 3 && (k.startsWith(n) || n.startsWith(k)); });
        if (pre.length === 1) hit = pre[0];
    }
    if (!hit) {
        let best = null, bd = Infinity;
        for (const x of list) { const v = lev(norm(key(x)), n); if (v < bd) { bd = v; best = x; } }
        if (best && bd <= Math.max(1, Math.floor(n.length / 4))) hit = best;
    }
    return hit || null;
}
/** A character by full name, else by first name (so "Apoline" still finds Apolline Delacour). */
const personMatch = (n, list) => bestMatch(n, list, x => x.name) || bestMatch(n, list, x => x.name.split(/\s+/)[0]);
function parseTag(text) {
    let m, last = null;
    TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(String(text ?? '')))) last = m[1];
    if (last == null) return null;
    const pick = { bg: null, outfits: {} };
    const open = openCast();
    const cast = open ? [...new Set([...S.scene.cast.map(id => S.chars[id]).filter(Boolean), ...roster()])] : S.scene.cast.map(id => S.chars[id]).filter(Boolean);
    for (const part of last.split(/[|;]/)) {
        const p = part.trim(); if (!p) continue;
        const i = p.indexOf(':');
        const who = i < 0 ? '' : p.slice(0, i).trim(), what = i < 0 ? p : p.slice(i + 1).trim();
        if (/^(cast|present|characters|people|who)$/i.test(who)) {
            if (!open) continue;
            pick.cast = /^(none|nobody|no one|-|)$/i.test(what) ? [] : [...new Set(what.split(/\s*(?:,|&|\band\b)\s*/i)
                .map(n => personMatch(n, cast)?.id).filter(Boolean))];
            continue;
        }
        if (!who || /^(background|location|place|bg|scene)$/i.test(who)) { const b = bestMatch(what, S.bgs, x => x.name); if (b) pick.bg = b.id; continue; }
        const c = personMatch(who, cast);
        const o = c && bestMatch(what, c.outfits, x => x.name);
        if (o) pick.outfits[c.id] = o.id;
    }
    return pick.bg || pick.cast || Object.keys(pick.outfits).length ? pick : null;
}
/** Another image of this outfit: the one shown longest ago (or never), so all the art gets used. */
const shownAt = new Map(); let shownN = 0;
function nextImg(c, outfit) {
    const all = c.imgs.filter(i => i.outfit === outfit), sprites = all.filter(i => i.kind !== 'full');
    const cur = currentImg(c), list = sprites.length ? sprites : all, others = list.filter(i => i !== cur);
    if (cur) shownAt.set(cur.id, ++shownN);
    if (!others.length) return list[0] || null;
    const oldest = Math.min(...others.map(i => shownAt.get(i.id) ?? 0)), pool = others.filter(i => (shownAt.get(i.id) ?? 0) === oldest);
    return pool[Math.floor(Math.random() * pool.length)];
}
/** Put a pick on stage. `live` = a new reply's pick: images rotate when the place changes or someone arrives,
    and the exact images are noted on the pick. Otherwise it's an earlier pick being brought back. */
function applyPick(pick, live = false) {
    let changed = false, moved = false, castChanged = false;
    const before = new Set(S.scene.cast);
    if (Array.isArray(pick.cast) && openCast() && !S.scene.lockCast) {
        // fixed characters stay; the rest follow the pick, keeping the order of those who stay
        const fixed = fixedIds(), want = new Set([...fixed, ...pick.cast.filter(id => S.chars[id])]);
        const next = [...S.scene.cast.filter(id => want.has(id)), ...[...want].filter(id => !S.scene.cast.includes(id))];
        if (next.length !== S.scene.cast.length || next.some((id, i) => id !== S.scene.cast[i])) {
            for (const id of S.scene.cast) if (!want.has(id)) { delete S.scene.pos[id]; delete S.scene.flip[id]; }
            S.scene.cast = next; if (P && !next.includes(P.ssel)) P.ssel = null; changed = castChanged = true;
        }
    }
    if (pick.bg && !S.scene.lockBg && pick.bg !== S.scene.bg && S.bgs.some(b => b.id === pick.bg)) { S.scene.bg = pick.bg; S.scene.pos = {}; changed = moved = true; }
    for (const cid of S.scene.cast) {
        const c = S.chars[cid]; if (!c || S.scene.lockOutfit[cid]) continue;
        const cur = currentImg(c), want = pick.outfits?.[cid];
        let img = null;
        if (want && want !== cur?.outfit) img = (!live && c.imgs.find(i => i.id === pick.imgs?.[cid] && i.outfit === want)) || nextImg(c, want);
        else if (live && cur?.outfit && (moved || !before.has(cid))) img = nextImg(c, cur.outfit);
        if (img && img !== cur) { c.cur = img.id; changed = true; }
    }
    if (live) {
        pick.imgs = Object.fromEntries(Object.keys(pick.outfits).filter(id => S.chars[id] && currentImg(S.chars[id])?.outfit === pick.outfits[id]).map(id => [id, currentImg(S.chars[id]).id]));
        pick.wide = moved || castChanged || !!S.scene.fresh;
    }
    if (S.scene.fresh && (pick.bg || pick.cast || Object.keys(pick.outfits || {}).length)) { S.scene.fresh = false; if (!changed) save(); }
    if (changed) { save(); if (P) render(); pushScene(); }
    return changed;
}
function storePick(msg, pick) {
    const rec = { bg: pick.bg, outfits: pick.outfits, imgs: pick.imgs || {}, wide: !!pick.wide };
    if (Array.isArray(pick.cast)) rec.cast = pick.cast;
    msg.extra ||= {}; msg.extra.art_engine = rec;
    const si = msg.swipe_info?.[msg.swipe_id];
    if (si && typeof si === 'object') { si.extra ||= {}; si.extra.art_engine = structuredClone(rec); }
}
/** The newest pick for each thing in the chat (a reply may only name some of them). */
function restoreFromChat() {
    if (!S.ai.on) return;
    const chat = ctx().chat || [], pick = { bg: null, outfits: {}, imgs: {} };
    for (let i = chat.length - 1; i >= 0; i--) {
        const r = chat[i]?.extra?.art_engine; if (!r) continue;
        if (!pick.bg && r.bg) pick.bg = r.bg;
        if (!pick.cast && Array.isArray(r.cast)) pick.cast = r.cast;
        for (const [k, v] of Object.entries(r.outfits || {})) if (!(k in pick.outfits)) { pick.outfits[k] = v; pick.imgs[k] = r.imgs?.[k]; }
    }
    applyPick(pick);
}

let pendingCall = null, calling = false;
async function onMessageReceived(mesId, type) {
    const c = ctx(), msg = c.chat?.[mesId];
    if (!msg || msg.is_user || msg.is_system || type === 'quiet') return;
    // the tag is always taken out of the message, whatever the mode
    const pick = parseTag(msg.mes);
    TAG_RE.lastIndex = 0;
    const hadTag = TAG_RE.test(msg.mes);
    if (hadTag) {
        msg.mes = msg.mes.replace(TAG_RE, '').replace(/\s+$/, '');
        if (Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number') msg.swipes[msg.swipe_id] = msg.mes;
    }
    if (S.ai.on && S.ai.mode === 'tag' && pick) { applyPick(pick, true); storePick(msg, pick); }
    else if (S.ai.on && S.ai.mode === 'call' && type !== 'first_message') { pendingCall = msg; callWhenIdle(); }
    if (hadTag || pick) c.saveChat?.();
    // A new reply isn't drawn yet (it's drawn right after this event, already without the tag);
    // a streamed reply or a swipe is, so redraw that one.
    if (hadTag && document.querySelector(`#chat .mes[mesid="${mesId}"]`)) {
        try { c.updateMessageBlock(mesId, msg); } catch (e) { console.warn('[Art Engine] could not redraw the message', e); }
    }
}
/** Ask for the scene once SillyTavern is idle. A streamed reply arrives after its "generation ended" event and
    a normal one before it, and a group may still have members to go, so this waits instead of relying on order. */
let callTimer = 0, groupBusy = false;
function callWhenIdle() {
    clearTimeout(callTimer);
    callTimer = setTimeout(() => {
        if (!pendingCall) return;
        if (calling || groupBusy || document.body.dataset.generating === 'true') { callWhenIdle(); return; }
        const msg = pendingCall; pendingCall = null;
        if (ctx().chat.includes(msg)) runSceneCall(msg);
    }, 400);
}
async function runSceneCall(msg) {
    const instr = aiInstruction(true);
    if (!instr || !S.ai.on || S.ai.mode !== 'call') return;
    calling = true;
    try {
        const out = String(await ctx().generateQuietPrompt({ quietPrompt: instr, skipWIAN: true, responseLength: 80, removeReasoning: true }) ?? '');
        const pick = parseTag(out) || parseTag(`[scene: ${out.replace(/^[^:]*scene\s*:/i, '').replace(/[[\]]/g, '')}]`);
        if (pick && ctx().chat.includes(msg)) { applyPick(pick, true); storePick(msg, pick); ctx().saveChat?.(); updateSpeaker(); }
    } catch (e) {
        console.warn('[Art Engine] scene call failed', e);
    } finally { calling = false; }
}

/* ---------- following the chat ---------- */

function chatAvatars() {
    const c = ctx();
    if (c.groupId) return c.groups.find(g => g.id === c.groupId)?.members || [];
    const ch = c.characterId != null ? c.characters[c.characterId] : null;
    return ch?.avatar ? [ch.avatar] : [];
}
const linkedTo = avatar => avatar ? charList().find(x => x.avatar === avatar) || null : null;
/** Characters whose card is in this chat: always on stage. */
const fixedIds = () => { const av = chatAvatars(); return charList().filter(c => c.avatar && av.includes(c.avatar)).map(c => c.id); };
/** Open cast: the chat has a card with no Art Engine character linked to it (a narrator, or a card you
    never set up), so any of your characters can appear and the AI decides who's present. */
function openCast() {
    if (!S.openCast) return false;
    const av = chatAvatars();
    return av.length > 0 && av.some(a => !linkedTo(a));
}
/** Characters an open cast can draw on: anyone with a cut-out image. */
const roster = () => charList().filter(c => c.imgs.some(i => i.kind !== 'full'));
function onChatChanged() {
    const c = ctx(), id = c.chatId || null, ids = fixedIds(), sc = S.scene;
    if (id && id === openChat) {
        // same chat (a group's members changed): only bring linked characters in line
        if (S.followChat) followFixed(ids, JSON.parse(savedScene || '{}').fixed || []);
        save();
    } else {
        openChat = null; pendingCall = null; groupBusy = false; // nothing is written to the chat while it loads
        const snap = id ? c.chatMetadata?.[MODULE] : null;
        if (snap) {
            Object.assign(sc, structuredClone({ bg: snap.bg ?? null, cast: snap.cast || [], pos: snap.pos || {}, flip: snap.flip || {},
                lockBg: !!snap.lockBg, lockOutfit: snap.lockOutfit || {}, lockCast: !!snap.lockCast, fresh: !!snap.fresh }));
            if (!S.bgs.some(b => b.id === sc.bg)) sc.bg = null;
            sc.cast = sc.cast.filter(x => S.chars[x]);
            for (const x of Object.values(S.chars)) x.cur = snap.cur?.[x.id] || null;
            if (S.followChat) followFixed(ids, snap.fixed || []);
        } else if (id) {
            // first time here: default outfits, no pins. The background stays only as a stand-in until one is picked.
            Object.assign(sc, { pos: {}, flip: {}, lockBg: false, lockOutfit: {}, lockCast: false, fresh: true });
            if (S.followChat) sc.cast = ids;
            for (const x of Object.values(S.chars)) x.cur = null;
            restoreFromChat(); // a chat from before scenes were kept per chat still has the AI's picks on its messages
        } else if (S.followChat) Object.assign(sc, { cast: [], pos: {}, flip: {} });
        savedScene = JSON.stringify(chatScene()); openChat = id;
        c.saveSettingsDebounced();
    }
    if (P && !sc.cast.includes(P.ssel)) P.ssel = null;
    if (sc.cast.length && S.autoOpen && !P && !popOpen()) openWindow('stage');
    else { if (P?.view === 'stage') render(); pushScene(); }
}
/** Characters newly linked to this chat join the stage; ones no longer linked leave. Hand changes stay. */
function followFixed(ids, was) {
    const next = [...S.scene.cast.filter(x => ids.includes(x) || !was.includes(x)), ...ids.filter(x => !was.includes(x) && !S.scene.cast.includes(x))];
    if (next.join() !== S.scene.cast.join()) { S.scene.cast = next; S.scene.pos = {}; }
}

/* ---------- settings UI ---------- */

function addUi() {
    $('#extensionsMenu').append(`<div id="ae_menu" class="list-group-item flex-container flexGap5 interactable" tabindex="0" title="Open Art Engine"><div class="fa-solid fa-palette extensionsMenuExtensionButton"></div>Art Engine</div>`);
    $('#ae_menu').on('click', () => openWindow());
    $('#extensions_settings2').append(`
    <div class="inline-drawer" id="ae_settings">
        <div class="inline-drawer-toggle inline-drawer-header"><b>Art Engine</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
        <div class="inline-drawer-content">
            <label class="checkbox_label"><input type="checkbox" id="ae_follow"> Put linked characters on the stage when their chat opens</label>
            <label class="checkbox_label" title="For narrator cards and any card with no Art Engine character linked to it. Linked characters in the same chat always stay on stage."><input type="checkbox" id="ae_opencast"> Cards with no linked character: the AI can bring in any of your characters</label>
            <label class="checkbox_label"><input type="checkbox" id="ae_autoopen"> Open the Art Engine window when that happens (unless the stage is popped out)</label>
            <label class="checkbox_label"><input type="checkbox" id="ae_calimp"> Calibrate transparent images when they're added</label>
            <label>Background blur: <span id="ae_blurv"></span><input type="range" id="ae_blur" min="0" max="12" step="1"></label>
            <label for="ae_motion">Motion (breathing, sway, camera drift, entrances)</label>
            <select id="ae_motion" class="text_pole"><option value="off">Off</option><option value="subtle">Subtle</option><option value="lively">Lively</option></select>
            <label class="checkbox_label"><input type="checkbox" id="ae_focus"> Highlight who's speaking (the others dim a little)</label>
            <label class="checkbox_label" title="With one or two characters on stage. New places and arrivals get a wide shot first. Needs Motion on."><input type="checkbox" id="ae_cam"> Camera moves in for conversations</label>
            <label class="checkbox_label" title="Now and then the camera glides in, pans slowly over a character or across the group, and pulls back. Moving the mouse in the pop-out brings back the full view. Replaces the conversation close-up there. Needs Motion on."><input type="checkbox" id="ae_director"> Director cam: slow zooms and pans on the popped-out stage</label>
            <label class="checkbox_label"><input type="checkbox" id="ae_bloom"> Glow from bright lights in the background</label>
            <label>Film finish (vignette and grain): <span id="ae_finv"></span><input type="range" id="ae_fin" min="0" max="100" step="5"></label>
            <hr>
            <label class="checkbox_label" title="Click, Space or the right arrow goes on; the left arrow goes back; A plays by itself; H hides the text."><input type="checkbox" id="ae_vn"> Visual novel mode: show replies in a text box on the popped-out stage</label>
            <label class="checkbox_label"><input type="checkbox" id="ae_vnlines"> Only show spoken lines, skip the narration</label>
            <hr>
            <label class="checkbox_label"><input type="checkbox" id="ae_ai"> Let the AI pick the background and outfits</label>
            <label for="ae_aimode">How the AI picks</label>
            <select id="ae_aimode" class="text_pole">
                <option value="tag">Tag at the end of each reply (default)</option>
                <option value="call">Separate AI call after each reply</option>
            </select>
            <small id="ae_aihint"></small>
            <div class="flex-container"><div class="menu_button" id="ae_aishow"><i class="fa-solid fa-eye"></i> Show what the AI is told</div></div>
            <small>Pin the background or an outfit on the stage (the pin buttons) to stop the AI changing it. Pins belong to the chat they were set in.</small>
            <div class="flex-container">
                <div class="menu_button" id="ae_open"><i class="fa-solid fa-palette"></i> Open Art Engine</div>
                <div class="menu_button" id="ae_pop"><i class="fa-solid fa-up-right-from-square"></i> Pop out the stage</div>
                <div class="menu_button" id="ae_resetpos">Reset window position</div>
            </div>
        </div>
    </div>`);
    $('#ae_opencast').prop('checked', S.openCast).on('change', e => { S.openCast = e.target.checked; save(); if (P) render(); });
    $('#ae_follow').prop('checked', S.followChat).on('change', e => { S.followChat = e.target.checked; save(); if (S.followChat) onChatChanged(); });
    $('#ae_autoopen').prop('checked', S.autoOpen).on('change', e => { S.autoOpen = e.target.checked; save(); });
    $('#ae_calimp').prop('checked', S.calOnImport).on('change', e => { S.calOnImport = e.target.checked; save(); });
    const blur = () => $('#ae_blurv').text(`${S.scene.blur}px`);
    $('#ae_blur').val(S.scene.blur).on('input', e => { S.scene.blur = +e.target.value; blur(); save(); pushScene(); });
    blur();
    $('#ae_motion').val(S.scene.motion || 'subtle').on('change', e => { S.scene.motion = e.target.value; save(); pushScene(); });
    $('#ae_focus').prop('checked', S.scene.focus !== false).on('change', e => { S.scene.focus = e.target.checked; save(); pushScene(); });
    $('#ae_cam').prop('checked', S.scene.camera !== false).on('change', e => { S.scene.camera = e.target.checked; save(); pushScene(); });
    $('#ae_director').prop('checked', S.scene.director !== false).on('change', e => { S.scene.director = e.target.checked; save(); pushScene(); });
    $('#ae_bloom').prop('checked', S.scene.bloom !== false).on('change', e => { S.scene.bloom = e.target.checked; save(); pushScene(); });
    const fin = () => $('#ae_finv').text(S.scene.finish ? S.scene.finish + '%' : 'off');
    $('#ae_fin').val(S.scene.finish ?? 50).on('input', e => { S.scene.finish = +e.target.value; fin(); save(); pushScene(); });
    fin();
    $('#ae_vnlines').prop('checked', S.vn.linesOnly).prop('disabled', !S.vn.on).on('change', e => { S.vn.linesOnly = e.target.checked; save(); pushVn(); });
    $('#ae_vn').prop('checked', S.vn.on).on('change', e => { S.vn.on = e.target.checked; $('#ae_vnlines').prop('disabled', !S.vn.on); save(); pushVn(); });
    const aiHint = () => {
        $('#ae_aihint').text(S.ai.mode === 'tag'
            ? 'The AI ends each reply with a short [scene: …] line. Art Engine reads it and removes it, so you never see it. No extra requests. (While a reply streams, the line may flash briefly.)'
            : 'After each reply, Art Engine makes one extra short request that only picks the scene. Your replies stay untouched, but it costs an extra request and takes a moment longer.');
        $('#ae_aimode').prop('disabled', !S.ai.on);
    };
    $('#ae_ai').prop('checked', S.ai.on).on('change', e => { S.ai.on = e.target.checked; save(); aiHint(); setInjection(false); render(); });
    $('#ae_aimode').val(S.ai.mode).on('change', e => { S.ai.mode = e.target.value; save(); aiHint(); setInjection(false); });
    aiHint();
    $('#ae_aishow').on('click', () => {
        const t = aiInstruction(S.ai.mode === 'call');
        const html = t ? `<pre style="white-space:pre-wrap;text-align:left">${esc(t)}</pre>`
            : '<p>Nothing to choose right now. The AI gets an instruction once there are at least two backgrounds, a character on stage has at least two outfits with images, or a narrator chat is open.</p>';
        ctx().callGenericPopup(html, ctx().POPUP_TYPE.TEXT, '', { wide: true });
    });
    $('#ae_open').on('click', () => openWindow());
    $('#ae_pop').on('click', popOut);
    $('#ae_resetpos').on('click', () => {
        S.layout = null; save();
        if (P) { Object.assign(P, { w: 640, h: 600, x: innerWidth - 664, y: 60, locked: false, min: false }); place(); render(); }
        toast('info', 'Window position reset.');
    });
}

jQuery(async () => {
    loadSettings();
    addUi();
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.CHAT_CHANGED, onChatChanged);
    eventSource.on(eventTypes.GROUP_UPDATED, onChatChanged);
    // the AI picks the scene
    eventSource.on(eventTypes.GENERATION_STARTED, (type, _opt, dryRun) => {
        if (!dryRun) genType = type;
        setInjection(!dryRun && type !== 'quiet' && type !== 'impersonate');
    });
    eventSource.on(eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    eventSource.on(eventTypes.GROUP_WRAPPER_STARTED, () => { groupBusy = true; });
    eventSource.on(eventTypes.GROUP_WRAPPER_FINISHED, () => { groupBusy = false; });
    eventSource.on(eventTypes.MESSAGE_SWIPED, restoreFromChat);
    eventSource.on(eventTypes.MESSAGE_DELETED, restoreFromChat);
    // speaker focus
    for (const ev of ['CHAT_CHANGED', 'MESSAGE_RECEIVED', 'MESSAGE_DELETED', 'MESSAGE_SWIPED']) eventSource.on(eventTypes[ev], () => setTimeout(updateSpeaker));
    // in a group, focus moves to the member about to reply as soon as they're picked
    eventSource.on(eventTypes.GROUP_MEMBER_DRAFTED, chId => {
        if (calling) return; // our own scene request, not a reply
        const avatar = draftedAvatar = ctx().characters[chId]?.avatar || null;
        drafted = linkedTo(avatar)?.id || null;
        setSpeaker(drafted);
    });
    eventSource.on(eventTypes.STREAM_TOKEN_RECEIVED, startTalking);
    // visual novel mode
    eventSource.on(eventTypes.STREAM_TOKEN_RECEIVED, streamVn);
    for (const ev of ['CHAT_CHANGED', 'CHARACTER_MESSAGE_RENDERED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_UPDATED', 'GENERATION_ENDED', 'GENERATION_STOPPED']) if (eventTypes[ev]) eventSource.on(eventTypes[ev], pushVn);
    for (const ev of ['GENERATION_ENDED', 'GENERATION_STOPPED', 'CHAT_CHANGED']) eventSource.on(eventTypes[ev], stopTalking);
    // in a group, one member finishing hands over to the next: stop talking when their message lands
    eventSource.on(eventTypes.MESSAGE_RECEIVED, stopTalking);
    addEventListener('resize', () => P && place());
});
