// Art Engine: floating, resizable panels that store and show character images,
// sorted by category tabs built from tags (location, outfit, mood).
// Images are uploaded to SillyTavern's user images folder (the same folder the
// built-in gallery uses for that character); only metadata is kept in settings.

const MODULE = 'art_engine';
const DIMS = [
    { k: 'location', label: 'Location' },
    { k: 'outfit', label: 'Outfit' },
    { k: 'mood', label: 'Mood' },
];
const DEFAULTS = { autoOpen: true, chars: {}, layout: {}, last: null };
const FORMATS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp' };

const ctx = () => SillyTavern.getContext();
let S;                 // settings
const panels = [];     // open panels
let zTop = 2100;

/* ---------- helpers ---------- */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
/** Paths are stored as "user/images/<folder>/<file>" (no leading slash, forward slashes). */
const normPath = path => String(path).replace(/\\/g, '/').replace(/^\/+/, '');
const src = path => encodeURI(normPath(path));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const save = () => ctx().saveSettingsDebounced();
const toast = (type, msg) => window.toastr?.[type]?.(msg, 'Art Engine');

function loadSettings() {
    const all = ctx().extensionSettings;
    all[MODULE] = Object.assign({}, DEFAULTS, all[MODULE] || {});
    S = all[MODULE];
    for (const c of Object.values(S.chars)) {
        c.cats ||= []; c.imgs ||= [];
        for (const i of c.imgs) { i.tags ||= {}; i.path = normPath(i.path); }
    }
}

const charList = () => Object.values(S.chars).sort((a, b) => a.name.localeCompare(b.name));
const stChar = avatar => ctx().characters.find(c => c.avatar === avatar);
function galleryFolder(avatar, fallback) {
    const ch = avatar && stChar(avatar);
    return ctx().extensionSettings.gallery?.folders?.[avatar] ?? ch?.name ?? fallback;
}

/** Images shown for a panel's current tab and filters. */
function viewImages(p, c, ignoreDim) {
    const cat = c.cats.find(x => x.id === p.tab);
    return c.imgs.filter(img => {
        if (cat) for (const d of DIMS) if (cat.tags[d.k] && img.tags[d.k] !== cat.tags[d.k]) return false;
        for (const [k, v] of Object.entries(p.filters)) if (k !== ignoreDim && (img.tags[k] || '') !== v) return false;
        return true;
    });
}
/** Every value a dimension has for a character, from its images and categories. */
function values(c, k) {
    const set = new Set();
    for (const i of c.imgs) if (i.tags[k]) set.add(i.tags[k]);
    for (const x of c.cats) if (x.tags[k]) set.add(x.tags[k]);
    return [...set].sort((a, b) => a.localeCompare(b));
}
/** Tags a newly added image gets: the tab's tags plus active filters. */
function currentTags(p, c) {
    const cat = c.cats.find(x => x.id === p.tab);
    const t = {};
    for (const d of DIMS) {
        const v = cat?.tags[d.k] || p.filters[d.k];
        if (v) t[d.k] = v;
    }
    return t;
}

/* ---------- server calls ---------- */

function readBase64(file) {
    return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1]);
        r.onerror = () => rej(r.error);
        r.readAsDataURL(file);
    });
}
async function uploadFiles(p, files) {
    const c = S.chars[p.cid];
    if (!c) return;
    const list = [...files].filter(f => FORMATS[f.type]);
    if (!list.length) { toast('warning', 'Only PNG, JPG, WebP, GIF and BMP images can be added.'); return; }
    const tags = currentTags(p, c);
    let ok = 0;
    for (const f of list) {
        try {
            const res = await fetch('/api/images/upload', {
                method: 'POST',
                headers: ctx().getRequestHeaders(),
                body: JSON.stringify({ image: await readBase64(f), format: FORMATS[f.type], filename: `ae_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ch_name: c.folder }),
            });
            if (!res.ok) throw new Error(await res.text());
            const { path } = await res.json();
            c.imgs.push({ id: uid(), path: normPath(path), tags: { ...tags }, added: Date.now() });
            ok++;
        } catch (e) {
            console.error('[Art Engine] upload failed', e);
        }
    }
    save(); renderAll(p.cid);
    if (ok) toast('success', `Added ${ok} image${ok > 1 ? 's' : ''} to ${c.name}.`);
    if (ok < list.length) toast('error', `${list.length - ok} image${list.length - ok > 1 ? 's' : ''} could not be uploaded.`);
}
async function listFolder(folder) {
    const res = await fetch('/api/images/list', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ folder }) });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()).map(f => `user/images/${folder}/${f}`);
}
async function deleteFile(path) {
    const res = await fetch('/api/images/delete', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ path }) });
    return res.ok;
}

/* ---------- panels ---------- */

function openPanel(cid, auto = false) {
    const have = panels.find(p => p.cid === cid && cid);
    if (have) { have.min = false; place(have); front(have); return have; }
    const p = { id: uid(), cid: cid || null, auto, tab: 'all', filters: {}, view: 'grid', idx: 0, edit: false, sel: new Set(), min: false, rows: 'location', cols: 'outfit', third: '' };
    p.el = document.createElement('div');
    p.el.className = 'ae-panel';
    p.el.tabIndex = -1;
    p.bubble = document.createElement('button');
    p.bubble.className = 'ae-bubble';
    p.bubble.title = 'Open Art Engine';
    document.body.append(p.el, p.bubble);
    panels.push(p);
    wire(p);
    const L = S.layout[cid] || {};
    const n = panels.length - 1;
    p.w = L.w || 420; p.h = L.h || 600;
    p.x = L.x ?? innerWidth - p.w - 24 - n * 30; p.y = L.y ?? 70 + n * 30;
    p.locked = !!L.locked;
    resetView(p);
    render(p); place(p); front(p);
    return p;
}
function closePanel(p) {
    p.el.remove(); p.bubble.remove();
    panels.splice(panels.indexOf(p), 1);
}
function front(p) { p.el.style.zIndex = p.bubble.style.zIndex = ++zTop; }
function place(p) {
    p.w = clamp(p.w, 300, innerWidth - 8); p.h = clamp(p.h, 260, innerHeight - 8);
    p.x = clamp(p.x, 4 - p.w + 80, innerWidth - 80); p.y = clamp(p.y, 4, innerHeight - 40);
    Object.assign(p.el.style, { left: p.x + 'px', top: p.y + 'px', width: p.w + 'px', height: p.h + 'px' });
    Object.assign(p.bubble.style, { left: clamp(p.x, 4, innerWidth - 60) + 'px', top: p.y + 'px' });
    p.el.hidden = p.min; p.bubble.hidden = !p.min;
    p.el.classList.toggle('ae-locked', p.locked);
}
function saveLayout(p) {
    if (!p.cid) return;
    S.layout[p.cid] = { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.w), h: Math.round(p.h), locked: p.locked };
    save();
}
function resetView(p) {
    p.tab = 'all'; p.filters = {}; p.edit = false; p.sel.clear(); p.idx = 0;
    const c = S.chars[p.cid];
    p.view = c && c.imgs.length === 1 ? 'viewer' : 'grid';
}
const renderAll = cid => panels.filter(p => p.cid === cid).forEach(render);

/* ---------- rendering ---------- */

function render(p) {
    const c = S.chars[p.cid];
    if (p.cid && !c) p.cid = null;
    if (c && S.last !== c.id) { S.last = c.id; save(); } // opening from the menu returns here
    const linked = c?.avatar ? stChar(c.avatar) : null;
    const opts = charList().map(x => `<option value="${esc(x.id)}"${x.id === p.cid ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
    let html = `
    <div class="ae-head">
        <i class="fa-solid fa-palette ae-logo" aria-hidden="true"></i>
        <span class="ae-title">Art Engine</span>
        <select class="ae-char text_pole" aria-label="Character">${c ? '' : '<option value="" selected>Choose…</option>'}${opts}<option value="__new">+ Add new character</option></select>
        ${c ? `<button class="ae-ib ae-link${c.avatar ? ' on' : ''}${c.avatar && !linked ? ' broken' : ''}" data-a="charset" title="${esc(c.avatar ? (linked ? `Linked to the character card “${linked.name}”` : 'Linked card not found') : 'Not linked to a character card')} · click for character settings"><i class="fa-solid fa-${c.avatar ? 'link' : 'link-slash'}"></i></button>` : ''}
        <span class="ae-sp"></span>
        <button class="ae-ib" data-a="lock" title="${p.locked ? 'Unlock position and size' : 'Lock position and size'}"><i class="fa-solid fa-${p.locked ? 'lock' : 'lock-open'}"></i></button>
        <button class="ae-ib" data-a="min" title="Minimize"><i class="fa-solid fa-minus"></i></button>
        <button class="ae-ib" data-a="close" title="Close"><i class="fa-solid fa-xmark"></i></button>
    </div>`;
    if (!c) {
        html += `<div class="ae-body ae-empty"><i class="fa-solid fa-palette"></i><p>${S.chars && Object.keys(S.chars).length ? 'Choose a character above.' : 'Add your first character to start a gallery.'}</p><button class="menu_button" data-a="newchar">Add new character</button></div>`;
        p.el.innerHTML = html + '<div class="ae-modal" hidden></div>';
        p.bubble.innerHTML = '<i class="fa-solid fa-palette"></i>';
        return;
    }
    if (p.view !== 'coverage') {
        html += `<div class="ae-tabs" role="tablist">
            <button class="ae-tab${p.tab === 'all' ? ' on' : ''}" data-tab="all" role="tab" aria-selected="${p.tab === 'all'}">All</button>
            ${c.cats.map(x => `<button class="ae-tab${p.tab === x.id ? ' on' : ''}" data-tab="${esc(x.id)}" role="tab" aria-selected="${p.tab === x.id}" title="${esc(tagText(x.tags))}">${esc(x.name)}${p.edit ? ` <i class="fa-solid fa-pen ae-tabedit" data-a="editcat" data-id="${esc(x.id)}" title="Edit category"></i>` : ''}</button>`).join('')}
            <button class="ae-tab ae-add" data-a="newcat" title="Add a category"><i class="fa-solid fa-plus"></i></button>
        </div>`;
        html += chips(p, c);
    }
    const imgs = viewImages(p, c);
    if (p.view === 'coverage') html += coverage(p, c);
    else if (!imgs.length) html += `<div class="ae-body ae-drop ae-empty"><i class="fa-solid fa-images"></i><p>Drop images here to add them${dropLabel(p, c)}.</p><label class="menu_button ae-file">Choose files<input type="file" accept="image/*" multiple></label></div>`;
    else if (p.view === 'viewer') html += viewer(p, imgs);
    else html += grid(p, imgs);
    html += footer(p, c, imgs);
    p.el.innerHTML = html + '<div class="ae-modal" hidden></div><div class="ae-dropmask">Drop to add images' + esc(dropLabel(p, c)) + '</div>';
    const first = imgs[0] || c.imgs[0];
    p.bubble.innerHTML = first ? `<img src="${src(first.path)}" alt="">` : '<i class="fa-solid fa-palette"></i>';
    p.bubble.title = `Open Art Engine: ${c.name}`;
}
function tagText(tags) { return DIMS.filter(d => tags[d.k]).map(d => `${d.label}: ${tags[d.k]}`).join(' · ') || 'No tags'; }
function dropLabel(p, c) {
    const t = currentTags(p, c);
    const parts = DIMS.filter(d => t[d.k]).map(d => t[d.k]);
    return parts.length ? ` as ${parts.join(' · ')}` : ` to ${c.name}`;
}
function chips(p, c) {
    const cat = c.cats.find(x => x.id === p.tab);
    let out = '';
    for (const d of DIMS) {
        if (cat?.tags[d.k]) continue;
        const vals = [...new Set(viewImages(p, c, d.k).map(i => i.tags[d.k]).filter(Boolean))].sort();
        if (!vals.length && !p.filters[d.k]) continue;
        if (p.filters[d.k] && !vals.includes(p.filters[d.k])) vals.push(p.filters[d.k]);
        out += `<span class="ae-chiplabel">${d.label}</span>` + vals.map(v => `<button class="ae-chip${p.filters[d.k] === v ? ' on' : ''}" data-dim="${d.k}" data-val="${esc(v)}">${esc(v)}</button>`).join('');
    }
    return out ? `<div class="ae-chips">${out}</div>` : '';
}
function grid(p, imgs) {
    return `<div class="ae-body ae-drop ae-grid${p.edit ? ' editing' : ''}">${imgs.map((i, n) => `
        <button class="ae-thumb${p.sel.has(i.id) ? ' sel' : ''}" data-n="${n}" data-id="${esc(i.id)}" draggable="${p.edit}" title="${esc(tagText(i.tags))}">
            <img src="${src(i.path)}" alt="" loading="lazy" draggable="false">
            ${p.edit ? `<span class="ae-check"><i class="fa-solid fa-check"></i></span>` : ''}
        </button>`).join('')}</div>`;
}
function viewer(p, imgs) {
    p.idx = clamp(p.idx, 0, imgs.length - 1);
    const i = imgs[p.idx];
    return `<div class="ae-body ae-drop ae-viewer">
        <div class="ae-main">
            <img src="${src(i.path)}" alt="" draggable="false" data-a="lightbox" title="${esc(tagText(i.tags))} · click for full size">
            ${imgs.length > 1 ? `<button class="ae-nav prev" data-a="prev" title="Previous (←)"><i class="fa-solid fa-chevron-left"></i></button><button class="ae-nav next" data-a="next" title="Next (→)"><i class="fa-solid fa-chevron-right"></i></button>` : ''}
            ${imgs.length > 1 ? `<button class="ae-ib ae-back" data-a="grid" title="Back to all images"><i class="fa-solid fa-table-cells-large"></i></button>` : ''}
        </div>
        ${imgs.length > 1 ? `<div class="ae-strip">${imgs.map((x, n) => `<button class="ae-st${n === p.idx ? ' on' : ''}" data-n="${n}"><img src="${src(x.path)}" alt="" loading="lazy" draggable="false"></button>`).join('')}</div>` : ''}
    </div>`;
}
function coverage(p, c) {
    const others = DIMS.filter(d => d.k !== p.rows && d.k !== p.cols);
    const third = others[0];
    const rowsV = axis(c, p.rows), colsV = axis(c, p.cols);
    const dimOpts = sel => DIMS.map(d => `<option value="${d.k}"${d.k === sel ? ' selected' : ''}>${d.label}</option>`).join('');
    const pool = c.imgs.filter(i => !p.third || (i.tags[third.k] || '') === p.third);
    let t = `<div class="ae-body ae-cov">
        <div class="ae-covbar">
            <label>Rows <select class="text_pole" data-cov="rows">${dimOpts(p.rows)}</select></label>
            <label>Columns <select class="text_pole" data-cov="cols">${dimOpts(p.cols)}</select></label>
            ${third ? `<label>${third.label} <select class="text_pole" data-cov="third"><option value="">Any</option>${values(c, third.k).map(v => `<option${v === p.third ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>` : ''}
        </div>`;
    if (!rowsV.length || !colsV.length) return t + `<p class="ae-hint">Tag some images (or add categories) with a ${DIMS.find(d => d.k === p.rows).label.toLowerCase()} and an ${DIMS.find(d => d.k === p.cols).label.toLowerCase()} to see coverage.</p></div>`;
    t += `<div class="ae-covwrap"><table class="ae-covt"><tr><th></th>${colsV.map(v => `<th scope="col">${esc(v || 'Untagged')}</th>`).join('')}</tr>`;
    for (const r of rowsV) {
        t += `<tr><th scope="row">${esc(r || 'Untagged')}</th>`;
        for (const col of colsV) {
            const hit = pool.filter(i => (i.tags[p.rows] || '') === r && (i.tags[p.cols] || '') === col);
            t += `<td><button class="ae-cell${hit.length ? ' full' : ''}" data-r="${esc(r)}" data-c="${esc(col)}" title="${esc((r || 'Untagged') + ' · ' + (col || 'Untagged'))}">${hit.length ? `<img src="${src(hit[0].path)}" alt="" loading="lazy"><span class="ae-count">${hit.length}</span>` : '<i class="fa-solid fa-plus"></i>'}</button></td>`;
        }
        t += '</tr>';
    }
    return t + '</table></div><p class="ae-hint">Click a cell to open those images, or an empty one to drop images straight into it. Empty cells are fine: nothing has to be filled.</p></div>';
}
function axis(c, k) {
    const v = values(c, k);
    if (c.imgs.some(i => !i.tags[k])) v.push('');
    return v;
}
function footer(p, c, imgs) {
    if (p.view === 'coverage') return `<div class="ae-foot"><span>${c.imgs.length} image${c.imgs.length === 1 ? '' : 's'} in total</span><span class="ae-sp"></span><button class="menu_button" data-a="closecov"><i class="fa-solid fa-arrow-left"></i> Back</button></div>`;
    if (p.edit) {
        const n = p.sel.size;
        return `<div class="ae-foot ae-editbar">
            <span>${n} selected</span>
            <button class="menu_button" data-a="selall">${n === imgs.length && n ? 'Select none' : 'Select all'}</button>
            <select class="text_pole" data-a="moveto" ${n ? '' : 'disabled'} aria-label="Move selected to category"><option value="">Move to…</option>${c.cats.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>
            <button class="menu_button" data-a="tags" ${n ? '' : 'disabled'}><i class="fa-solid fa-tags"></i> Tags</button>
            <button class="menu_button ae-danger" data-a="remove" ${n ? '' : 'disabled'}><i class="fa-solid fa-trash"></i> Remove</button>
            <span class="ae-sp"></span>
            <button class="menu_button" data-a="edit">Done</button>
        </div>`;
    }
    return `<div class="ae-foot">
        <span>${imgs.length} image${imgs.length === 1 ? '' : 's'}</span>
        <span class="ae-sp"></span>
        <label class="ae-ib ae-file" title="Add images from your computer"><i class="fa-solid fa-plus"></i><input type="file" accept="image/*" multiple></label>
        <button class="ae-ib" data-a="import" title="Add images already in this character's gallery folder"><i class="fa-solid fa-folder-open"></i></button>
        <button class="menu_button" data-a="edit" ${c.imgs.length ? '' : 'disabled'}><i class="fa-solid fa-pen"></i> Edit</button>
        <button class="menu_button" data-a="coverage"><i class="fa-solid fa-table-cells"></i> Coverage</button>
    </div>`;
}

/* ---------- events ---------- */

function wire(p) {
    const el = p.el;
    el.addEventListener('pointerdown', () => front(p));
    p.bubble.addEventListener('click', () => { p.min = false; place(p); front(p); });

    // move by dragging the header
    el.addEventListener('pointerdown', e => {
        if (!e.target.closest('.ae-head') || e.target.closest('button,select,input') || p.locked) return;
        e.preventDefault();
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        const move = ev => { p.x = ev.clientX - dx; p.y = ev.clientY - dy; place(p); };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); saveLayout(p); };
        addEventListener('pointermove', move); addEventListener('pointerup', up);
    });
    // resize with the corner grip (CSS resize), saved when it changes
    let rt = 0;
    new ResizeObserver(() => {
        if (p.el.hidden || !p.el.offsetWidth) return;
        const w = p.el.offsetWidth, h = p.el.offsetHeight;
        if (Math.abs(w - p.w) < 2 && Math.abs(h - p.h) < 2) return;
        p.w = w; p.h = h;
        clearTimeout(rt); rt = setTimeout(() => saveLayout(p), 400);
    }).observe(el);

    el.addEventListener('click', e => onClick(p, e));
    el.addEventListener('change', e => onChange(p, e));
    el.addEventListener('keydown', e => {
        if (e.target.closest('input,select,textarea')) return;
        if (p.view === 'viewer' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { step(p, e.key === 'ArrowLeft' ? -1 : 1); e.preventDefault(); }
    });

    // dropping files from the computer
    let dragDepth = 0;
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    el.addEventListener('dragenter', e => { if (!hasFiles(e) || !S.chars[p.cid]) return; e.preventDefault(); dragDepth++; el.classList.add('ae-dropping'); });
    el.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; el.classList.remove('ae-dropping'); } });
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
            if (tab && tab.dataset.tab !== 'all') moveTo(p, JSON.parse(moving), tab.dataset.tab);
            return;
        }
        if (!hasFiles(e)) return;
        e.preventDefault(); e.stopPropagation();
        dragDepth = 0; el.classList.remove('ae-dropping');
        if (S.chars[p.cid]) uploadFiles(p, e.dataTransfer.files);
    });
    // dragging thumbnails onto a tab (edit mode)
    el.addEventListener('dragstart', e => {
        const t = e.target.closest('.ae-thumb');
        if (!t || !p.edit) return;
        const ids = p.sel.has(t.dataset.id) ? [...p.sel] : [t.dataset.id];
        e.dataTransfer.setData('application/x-ae', JSON.stringify(ids));
        e.dataTransfer.effectAllowed = 'move';
    });
}

function step(p, d) {
    const c = S.chars[p.cid]; const n = viewImages(p, c).length;
    if (!n) return;
    p.idx = (p.idx + d + n) % n; render(p);
}

function onChange(p, e) {
    const t = e.target;
    if (t.classList.contains('ae-char')) {
        if (t.value === '__new') { t.value = p.cid || ''; charForm(p); return; }
        p.cid = t.value; p.auto = false;
        const L = S.layout[p.cid];
        if (L) { Object.assign(p, { x: L.x, y: L.y, w: L.w, h: L.h, locked: !!L.locked }); }
        resetView(p); render(p); place(p);
        return;
    }
    if (t.type === 'file' && t.files?.length) { uploadFiles(p, t.files); t.value = ''; return; }
    if (t.dataset.cov) {
        p[t.dataset.cov] = t.value;
        if (t.dataset.cov !== 'third') {
            // keep rows and columns different
            const other = t.dataset.cov === 'rows' ? 'cols' : 'rows';
            if (p[other] === t.value) p[other] = DIMS.find(d => d.k !== t.value && d.k !== p[t.dataset.cov]).k;
            p.third = '';
        }
        render(p); return;
    }
    if (t.dataset.a === 'moveto' && t.value) moveTo(p, [...p.sel], t.value);
}

function onClick(p, e) {
    const c = S.chars[p.cid];
    const a = e.target.closest('[data-a]')?.dataset.a;
    const tab = e.target.closest('.ae-tab[data-tab]');
    if (a === 'editcat') { e.stopPropagation(); catForm(p, c.cats.find(x => x.id === e.target.closest('[data-id]').dataset.id)); return; }
    if (tab && !a) {
        p.tab = tab.dataset.tab; p.filters = {}; p.idx = 0; p.sel.clear();
        const n = viewImages(p, c).length;
        p.view = n === 1 ? 'viewer' : 'grid';
        render(p); return;
    }
    const chip = e.target.closest('.ae-chip');
    if (chip) {
        const { dim, val } = chip.dataset;
        if (p.filters[dim] === val) delete p.filters[dim]; else p.filters[dim] = val;
        p.idx = 0; p.sel.clear();
        if (p.view === 'viewer' && viewImages(p, c).length > 1) p.view = 'grid';
        render(p); return;
    }
    const thumb = e.target.closest('.ae-thumb');
    if (thumb) {
        if (p.edit) { const id = thumb.dataset.id; p.sel.has(id) ? p.sel.delete(id) : p.sel.add(id); render(p); }
        else { p.idx = +thumb.dataset.n; p.view = 'viewer'; render(p); p.el.focus(); }
        return;
    }
    const st = e.target.closest('.ae-st');
    if (st) { p.idx = +st.dataset.n; render(p); return; }
    const cell = e.target.closest('.ae-cell');
    if (cell) {
        p.tab = 'all'; p.filters = {}; p.sel.clear(); p.idx = 0;
        p.filters[p.rows] = cell.dataset.r; p.filters[p.cols] = cell.dataset.c;
        const third = DIMS.find(d => d.k !== p.rows && d.k !== p.cols);
        if (p.third) p.filters[third.k] = p.third;
        // empty strings mean "untagged": keep them as filters so the view matches the cell
        const n = viewImages(p, c).length;
        p.view = n === 1 ? 'viewer' : 'grid';
        render(p); return;
    }
    switch (a) {
        case 'close': closePanel(p); break;
        case 'min': p.min = true; place(p); break;
        case 'lock': p.locked = !p.locked; saveLayout(p); place(p); render(p); break;
        case 'newchar': charForm(p); break;
        case 'charset': charForm(p, c); break;
        case 'newcat': catForm(p); break;
        case 'prev': step(p, -1); break;
        case 'next': step(p, 1); break;
        case 'grid': p.view = 'grid'; render(p); break;
        case 'lightbox': lightbox(p); break;
        case 'edit': p.edit = !p.edit; p.sel.clear(); if (p.edit) p.view = 'grid'; render(p); break;
        case 'selall': {
            const imgs = viewImages(p, c);
            if (p.sel.size === imgs.length) p.sel.clear(); else imgs.forEach(i => p.sel.add(i.id));
            render(p); break;
        }
        case 'tags': tagsForm(p); break;
        case 'remove': removeForm(p); break;
        case 'coverage': p.view = 'coverage'; p.edit = false; render(p); break;
        case 'closecov': p.view = 'grid'; render(p); break;
        case 'import': importFolder(p); break;
    }
}

function moveTo(p, ids, catId) {
    const c = S.chars[p.cid], cat = c.cats.find(x => x.id === catId);
    if (!cat) return;
    let n = 0;
    for (const i of c.imgs) if (ids.includes(i.id)) { for (const d of DIMS) if (cat.tags[d.k]) i.tags[d.k] = cat.tags[d.k]; n++; }
    p.sel.clear(); save(); renderAll(p.cid);
    toast('success', `Moved ${n} image${n === 1 ? '' : 's'} to ${cat.name}.`);
}

/* ---------- dialogs (inside the panel) ---------- */

function modal(p, title, body, buttons) {
    const m = p.el.querySelector('.ae-modal');
    m.innerHTML = `<form class="ae-dialog" role="dialog" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${body}<div class="ae-dbtns">${buttons.map((b, n) => `<button type="${b.primary ? 'submit' : 'button'}" class="menu_button${b.primary ? ' ae-primary' : ''}${b.danger ? ' ae-danger' : ''}" data-b="${n}">${esc(b.label)}</button>`).join('')}</div></form>`;
    m.hidden = false;
    const f = m.querySelector('form');
    const close = () => { m.hidden = true; m.innerHTML = ''; };
    f.addEventListener('submit', e => { e.preventDefault(); const b = buttons.find(x => x.primary); if (b && b.act(f) !== false) close(); });
    f.addEventListener('click', e => {
        const i = e.target.closest('[data-b]')?.dataset.b; if (i == null) return;
        const b = buttons[+i]; if (b.primary) return;
        if (!b.act || b.act(f) !== false) close();
    });
    f.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    f.querySelector('input,select')?.focus();
    return f;
}
const field = (f, n) => f.querySelector(`[name="${n}"]`);

function charForm(p, c) {
    const cards = [...ctx().characters].filter(x => x?.avatar).sort((a, b) => a.name.localeCompare(b.name));
    const cur = ctx().characterId != null ? ctx().characters[ctx().characterId] : null;
    const linkVal = c ? c.avatar || '' : cur?.avatar || '';
    const f = modal(p, c ? `Character settings: ${c.name}` : 'Add new character', `
        <label>Name<input class="text_pole" name="name" required value="${esc(c?.name ?? cur?.name ?? '')}" autocomplete="off"></label>
        <label>Link to a character card<select class="text_pole" name="link"><option value="">Not linked</option>${cards.map(x => `<option value="${esc(x.avatar)}"${x.avatar === linkVal ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <p class="ae-hint">When linked, this gallery opens by itself whenever that character's chat (or a group chat they're in) is opened.</p>
        <p class="ae-hint ae-folder"></p>`,
        [
            ...(c ? [{ label: 'Delete', danger: true, act: () => { deleteChar(p, c); } }] : []),
            { label: 'Cancel' },
            {
                label: c ? 'Save' : 'Add character', primary: true, act: f => {
                    const name = field(f, 'name').value.trim();
                    if (!name) { field(f, 'name').focus(); return false; }
                    const avatar = field(f, 'link').value || null;
                    if (c) {
                        c.name = name; c.avatar = avatar;
                    } else {
                        const n = { id: uid(), name, avatar, folder: galleryFolder(avatar, name), cats: [], imgs: [], created: Date.now() };
                        S.chars[n.id] = n; p.cid = n.id; p.auto = false; resetView(p);
                    }
                    save(); panels.forEach(render);
                },
            },
        ]);
    const folderInfo = () => {
        const fol = c ? c.folder : galleryFolder(field(f, 'link').value, field(f, 'name').value.trim() || 'the character name');
        f.querySelector('.ae-folder').textContent = `Images are stored in user/images/${fol}${c ? '' : ', the same folder SillyTavern\'s gallery uses'}.`;
    };
    f.addEventListener('input', folderInfo);
    field(f, 'link').addEventListener('change', () => { if (!c && !field(f, 'name').value.trim()) field(f, 'name').value = stChar(field(f, 'link').value)?.name || ''; folderInfo(); });
    folderInfo();
}
function deleteChar(p, c) {
    setTimeout(() => modal(p, `Delete ${c.name} from Art Engine?`, `<p>This removes the character, their categories and tags from Art Engine. The image files stay in <b>user/images/${esc(c.folder)}</b>, so you can import them again later.</p>`, [
        { label: 'Cancel' },
        {
            label: 'Delete', primary: true, danger: true, act: () => {
                delete S.chars[c.id]; delete S.layout[c.id]; save();
                for (const q of [...panels]) if (q.cid === c.id) { q.cid = charList()[0]?.id || null; resetView(q); render(q); }
            },
        },
    ]));
}

function tagInputs(c, vals = {}, mixed = {}) {
    return DIMS.map(d => `<label>${d.label}<input class="text_pole" name="${d.k}" list="ae-dl-${d.k}" value="${esc(vals[d.k] || '')}" placeholder="${mixed[d.k] ? 'Mixed: leave blank to keep' : 'None'}" autocomplete="off"><datalist id="ae-dl-${d.k}">${values(c, d.k).map(v => `<option value="${esc(v)}">`).join('')}</datalist></label>`).join('');
}
function catForm(p, cat) {
    const c = S.chars[p.cid];
    const f = modal(p, cat ? `Edit category: ${cat.name}` : 'Add a category', `
        <label>Category name<input class="text_pole" name="name" required value="${esc(cat?.name || '')}" placeholder="e.g. Gym" autocomplete="off"></label>
        <p class="ae-hint">This tab shows images with all of the tags below. Images dropped into it get these tags. Leave a tag blank to not use it.</p>
        ${tagInputs(c, cat?.tags)}`,
        [
            ...(cat ? [{ label: 'Delete', danger: true, act: () => { c.cats = c.cats.filter(x => x !== cat); if (p.tab === cat.id) p.tab = 'all'; save(); renderAll(c.id); } }] : []),
            { label: 'Cancel' },
            {
                label: cat ? 'Save' : 'Add category', primary: true, act: f => {
                    const name = field(f, 'name').value.trim();
                    if (!name) { field(f, 'name').focus(); return false; }
                    const tags = {};
                    for (const d of DIMS) { const v = field(f, d.k).value.trim(); if (v) tags[d.k] = v; }
                    if (!Object.keys(tags).length) tags.location = name;
                    if (cat) Object.assign(cat, { name, tags });
                    else { const n = { id: uid(), name, tags }; c.cats.push(n); p.tab = n.id; p.filters = {}; p.view = 'grid'; }
                    save(); renderAll(c.id);
                },
            },
        ]);
    if (!cat) {
        // suggest the name as the location until a location is typed
        field(f, 'name').addEventListener('input', () => { field(f, 'location').placeholder = field(f, 'name').value.trim() || 'None'; });
    }
}
function tagsForm(p) {
    const c = S.chars[p.cid];
    const imgs = c.imgs.filter(i => p.sel.has(i.id));
    const vals = {}, mixed = {};
    for (const d of DIMS) {
        const set = new Set(imgs.map(i => i.tags[d.k] || ''));
        if (set.size === 1) vals[d.k] = [...set][0]; else mixed[d.k] = true;
    }
    modal(p, `Tags for ${imgs.length} image${imgs.length === 1 ? '' : 's'}`, tagInputs(c, vals, mixed), [
        { label: 'Cancel' },
        {
            label: 'Save tags', primary: true, act: f => {
                for (const d of DIMS) {
                    const v = field(f, d.k).value.trim();
                    if (mixed[d.k] && !v) continue;
                    for (const i of imgs) { if (v) i.tags[d.k] = v; else delete i.tags[d.k]; }
                }
                p.sel.clear(); save(); renderAll(c.id);
            },
        },
    ]);
}
function removeForm(p) {
    const c = S.chars[p.cid];
    const imgs = c.imgs.filter(i => p.sel.has(i.id));
    modal(p, `Remove ${imgs.length} image${imgs.length === 1 ? '' : 's'}?`, `
        <p>They'll be removed from ${esc(c.name)}'s Art Engine gallery.</p>
        <label class="checkbox_label"><input type="checkbox" name="files"> Also delete the image files from SillyTavern (this can't be undone)</label>`,
        [
            { label: 'Cancel' },
            {
                label: 'Remove', primary: true, danger: true, act: f => {
                    const del = field(f, 'files').checked;
                    const ids = new Set(imgs.map(i => i.id));
                    c.imgs = c.imgs.filter(i => !ids.has(i.id));
                    p.sel.clear(); if (!c.imgs.length) p.edit = false;
                    save(); renderAll(c.id);
                    if (del) Promise.all(imgs.map(i => deleteFile(i.path))).then(r => {
                        const bad = r.filter(x => !x).length;
                        bad ? toast('error', `${bad} file${bad > 1 ? 's' : ''} could not be deleted.`) : toast('success', `Deleted ${r.length} file${r.length > 1 ? 's' : ''}.`);
                    });
                },
            },
        ]);
}
async function importFolder(p) {
    const c = S.chars[p.cid];
    let files;
    try { files = await listFolder(c.folder); } catch (e) { console.error(e); toast('error', 'Could not read the gallery folder.'); return; }
    const have = new Set(c.imgs.map(i => normPath(i.path)));
    const fresh = files.filter(f => !have.has(f));
    if (!fresh.length) { toast('info', `Every image in user/images/${c.folder} is already in Art Engine.`); return; }
    const tags = currentTags(p, c);
    modal(p, `Add ${fresh.length} image${fresh.length === 1 ? '' : 's'} from the gallery folder?`, `
        <p>Found in <b>user/images/${esc(c.folder)}</b> and not yet in Art Engine.</p>
        <div class="ae-preview">${fresh.slice(0, 12).map(f => `<img src="${src(f)}" alt="" loading="lazy">`).join('')}${fresh.length > 12 ? `<span>+${fresh.length - 12}</span>` : ''}</div>
        <p class="ae-hint">They'll be added ${esc(Object.keys(tags).length ? 'with the tags ' + tagText(tags) : 'without tags')}.</p>`,
        [
            { label: 'Cancel' },
            {
                label: 'Add images', primary: true, act: () => {
                    for (const f of fresh) c.imgs.push({ id: uid(), path: f, tags: { ...tags }, added: Date.now() });
                    save(); renderAll(c.id);
                    toast('success', `Added ${fresh.length} image${fresh.length === 1 ? '' : 's'}.`);
                },
            },
        ]);
}

/* ---------- full-size view ---------- */

function lightbox(p) {
    const c = S.chars[p.cid], imgs = viewImages(p, c);
    let n = p.idx;
    const box = document.createElement('div');
    box.className = 'ae-lightbox';
    box.tabIndex = -1;
    const draw = () => {
        box.innerHTML = `<img src="${src(imgs[n].path)}" alt="">
            <div class="ae-lbcap">${esc(tagText(imgs[n].tags))} · ${n + 1} / ${imgs.length}</div>
            <button class="ae-ib ae-lbx" data-x="close" title="Close (Esc)"><i class="fa-solid fa-xmark"></i></button>
            ${imgs.length > 1 ? '<button class="ae-nav prev" data-x="-1" title="Previous"><i class="fa-solid fa-chevron-left"></i></button><button class="ae-nav next" data-x="1" title="Next"><i class="fa-solid fa-chevron-right"></i></button>' : ''}`;
    };
    const go = d => { n = (n + d + imgs.length) % imgs.length; draw(); };
    const close = () => { box.remove(); p.idx = n; render(p); };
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

/* ---------- following the chat ---------- */

function chatAvatars() {
    const c = ctx();
    if (c.groupId) return c.groups.find(g => g.id === c.groupId)?.members || [];
    const ch = c.characterId != null ? c.characters[c.characterId] : null;
    return ch?.avatar ? [ch.avatar] : [];
}
function onChatChanged() {
    if (!S.autoOpen) return;
    const avatars = chatAvatars();
    const want = charList().filter(c => c.avatar && avatars.includes(c.avatar)).map(c => c.id);
    for (const p of [...panels]) if (p.auto && !want.includes(p.cid)) closePanel(p);
    for (const id of want) if (!panels.some(p => p.cid === id)) openPanel(id, true);
}
/** Open from the menu: the current chat's linked character, else the last one used, else setup. */
function openFromMenu() {
    const avatars = chatAvatars();
    const linked = charList().find(c => c.avatar && avatars.includes(c.avatar));
    const id = linked?.id || (S.chars[S.last] ? S.last : charList()[0]?.id) || null;
    const p = openPanel(id);
    p.min = false; place(p);
}

/* ---------- settings UI ---------- */

function addUi() {
    $('#extensionsMenu').append(`<div id="ae_menu" class="list-group-item flex-container flexGap5 interactable" tabindex="0" title="Open Art Engine"><div class="fa-solid fa-palette extensionsMenuExtensionButton"></div>Art Engine</div>`);
    $('#ae_menu').on('click', openFromMenu);
    $('#extensions_settings2').append(`
    <div class="inline-drawer" id="ae_settings">
        <div class="inline-drawer-toggle inline-drawer-header"><b>Art Engine</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
        <div class="inline-drawer-content">
            <label class="checkbox_label"><input type="checkbox" id="ae_autoopen"> Open linked characters' galleries when their chat opens</label>
            <div class="flex-container">
                <div class="menu_button" id="ae_open"><i class="fa-solid fa-palette"></i> Open Art Engine</div>
                <div class="menu_button" id="ae_resetpos">Reset panel positions</div>
            </div>
        </div>
    </div>`);
    $('#ae_autoopen').prop('checked', S.autoOpen).on('change', e => { S.autoOpen = e.target.checked; save(); if (S.autoOpen) onChatChanged(); });
    $('#ae_open').on('click', openFromMenu);
    $('#ae_resetpos').on('click', () => {
        S.layout = {}; save();
        panels.forEach((p, n) => { Object.assign(p, { w: 420, h: 600, x: innerWidth - 444 - n * 30, y: 70 + n * 30, locked: false, min: false }); place(p); render(p); });
        toast('info', 'Panel positions reset.');
    });
}

jQuery(async () => {
    loadSettings();
    addUi();
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.CHAT_CHANGED, onChatChanged);
    eventSource.on(eventTypes.GROUP_UPDATED, onChatChanged);
    addEventListener('resize', () => panels.forEach(place));
});
