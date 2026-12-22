// Art Engine compositing engine, shared by the in-page panel and the pop-out stage window.
// Ported from the scene tester: eye-level perspective layout by height and count,
// characters facing each other, and Auto-match (light/colour, haze, inner rim light,
// grain, edge soften, ground shadow) against the area of background behind each character.
//
// A scene is plain data, so it can be sent to the pop-out window as-is:
// {
//   bg:    { url, horizon } | null          horizon: fraction of the background image from the top, or null
//   blur:  4                                background blur in px at a 1200px-wide frame
//   sel:   key | null                       selected character (outline), panel only
//   cast:  [{ key, url, height, cal: { top, eyes, feet, facing, noflip },
//             look: { size, light, match, br, sat, haze, rim, grain, soft, shadow },   partial overrides of Auto-match
//             pos: { x, f } | null,          moved by hand: x in % of width, f = feet height from the bottom
//             flip: true | false | null }]   null = automatic facing
// }

export const CAM = 160;            // assumed camera (eye-level) height in cm
export const HEADS = 7.5;          // assumed body length in head-heights when feet are cropped
export const GROUND = .03;         // default ground line, fraction of the frame from the bottom
export const DEFAULT_HEIGHT = 165; // cm
export const LOOK_KEYS = ['size', 'light', 'match', 'br', 'sat', 'haze', 'rim', 'grain', 'soft', 'shadow'];

const LW = [.2126, .7152, .0722];
const luma = c => LW[0] * c[0] + LW[1] * c[1] + LW[2] * c[2];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- image analysis (cached per URL) ---------- */

const cache = new Map();
export function analyze(url) {
    if (!cache.has(url)) cache.set(url, measure(url));
    return cache.get(url);
}
function measure(url) {
    return new Promise(res => {
        const im = new Image();
        im.onload = () => {
            const ar = (im.naturalWidth / im.naturalHeight) || 1, M = 160;
            const w = ar >= 1 ? M : Math.max(1, Math.round(M * ar)), h = ar >= 1 ? Math.max(1, Math.round(M / ar)) : M;
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h);
            let d; try { d = x.getImageData(0, 0, w, h).data; } catch { d = null; }
            if (!d) return res({ ar, alpha: 0, mean: [.5, .5, .5], lum: .5, sd: .2, tm: 0, bm: 0, crop: false, w, h, d: null, dark: [0, 0, 0], det: 0, hi: { c: [255, 255, 255], u: .5, v: 0, lum: 1 } });
            let t = 0, n = 0; const S = [0, 0, 0], ls = [], rows = new Array(h).fill(0);
            for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
                const k = (y * w + i) * 4; if (d[k + 3] < 200) t++;
                if (d[k + 3] > 128) { S[0] += d[k]; S[1] += d[k + 1]; S[2] += d[k + 2]; n++; rows[y]++; ls.push(luma([d[k], d[k + 1], d[k + 2]]) / 255); }
            }
            n = n || 1; const mean = S.map(v => v / n / 255), lum = luma(mean);
            let sd = 0; for (const l of ls) sd += (l - lum) ** 2; sd = Math.sqrt(sd / (ls.length || 1)) || .15;
            const thr = Math.max(1, w * .02);
            let top = rows.findIndex(r => r >= thr), bot = h - 1; while (bot > 0 && rows[bot] < thr) bot--;
            if (top < 0) top = 0;
            const tm = top / h, bm = (h - 1 - bot) / h, crop = rows[h - 1] > w * .12;
            const L = []; for (let k = 0, p = 0; k < d.length; k += 4, p++) if (d[k + 3] > 128) L.push([luma([d[k], d[k + 1], d[k + 2]]), p]);
            L.sort((a, b) => b[0] - a[0]);
            const top3 = L.slice(0, Math.max(1, Math.round(L.length * .03)));
            const hc = [0, 0, 0]; let hu = 0, hv = 0;
            for (const [, p] of top3) { hc[0] += d[p * 4]; hc[1] += d[p * 4 + 1]; hc[2] += d[p * 4 + 2]; hu += (p % w) / w; hv += Math.floor(p / w) / h; }
            const m3 = top3.length, hcol = hc.map(v => Math.round(v / m3));
            // darkest ~5% of pixels (black level) and fine detail (neighbour contrast)
            const dk = L.slice(-Math.max(1, Math.round(L.length * .05))), dc = [0, 0, 0];
            for (const [, p] of dk) { dc[0] += d[p * 4]; dc[1] += d[p * 4 + 1]; dc[2] += d[p * 4 + 2]; }
            const dark = dc.map(v => v / dk.length / 255);
            let det = 0, dn = 0;
            for (let y = 0; y < h; y++) for (let i = 0; i < w - 1; i++) { const k = (y * w + i) * 4; if (d[k + 3] > 200 && d[k + 7] > 200) { det += Math.abs(luma([d[k], d[k + 1], d[k + 2]]) - luma([d[k + 4], d[k + 5], d[k + 6]])) / 255; dn++; } }
            det = dn ? det / dn : 0;
            res({ ar, alpha: t / (w * h), mean, lum, sd, tm, bm, crop, w, h, d, dark, det, hi: { c: hcol, u: hu / m3, v: hv / m3, lum: luma(hcol) / 255 } });
        };
        im.onerror = () => { cache.delete(url); res(null); };
        im.src = url;
    });
}
/** Is this a transparent cut-out (character sprite) rather than a full scene? */
export const isSprite = a => !!a && a.alpha > .05;
/** First-guess calibration from the image's outline. */
export function guessCal(a) {
    const top = a.tm, feet = a.crop ? null : 1 - a.bm;
    const eyes = feet != null ? top + (feet - top) / HEADS * .5 : top + .06;
    return { top, eyes, feet, facing: 'front', noflip: false, ok: false };
}
/** Body measurements of a calibrated sprite, in image-height fractions. */
export function body(cal) {
    const head = Math.max(.01, 2 * (cal.eyes - cal.top));
    const feetV = cal.feet != null ? cal.feet : cal.top + head * HEADS;
    return { head, feetV, bodyV: Math.max(.05, feetV - cal.top) };
}

/* ---------- styles (injected once per document) ---------- */

const CSS = `
.aes{position:relative;overflow:hidden;background:#000;user-select:none;touch-action:none}
.aes-bg{position:absolute;inset:0}
.aes-bg img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .4s}
.aes-bg img.on{opacity:1}
.aes-bg.blurred img{transform:scale(1.04)}
.aes-layer{position:absolute;inset:0}
.aes-sp{position:absolute;transform:translateX(-50%)}
.aes-sp.drag{transition:scale .6s,filter .6s}
.aes.interactive .aes-sp{cursor:grab}
.aes.interactive .aes-sp.drag{cursor:grabbing}
.aes-fig{position:relative;height:100%}
.aes-fig img{display:block;height:100%;width:auto;pointer-events:none}
.aes-sh{position:absolute;left:8%;right:8%;height:8%;background:radial-gradient(closest-side,#000d,#0000);pointer-events:none}
.aes-sp.on .aes-fig{outline:2px dashed var(--aes-acc,#e0a060);outline-offset:4px}
.aes-full{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:none}
.aes.full .aes-full{display:block}
.aes.full .aes-cam{display:none}
.aes-hz{position:absolute;left:0;right:0;height:22px;transform:translateY(-50%);cursor:ns-resize;z-index:900;display:none;touch-action:none;outline:none}
.aes-hz::before{content:'';position:absolute;left:0;right:0;top:10px;border-top:2px dashed #5ec8ff}
.aes-hz:focus-visible::before{border-top-width:4px}
.aes-hz span{position:absolute;left:10px;top:-14px;background:#5ec8ff;color:#06121c;font:600 12px sans-serif;padding:1px 8px;border-radius:999px;white-space:nowrap}
.aes-hz.unset::before{opacity:.5}
.aes.showhz .aes-hz{display:block}
.aes-cam{position:absolute;inset:0;transform-origin:50% 85%}
.aes-sp{transform-origin:50% 100%;transition:left .45s,bottom .45s,height .45s,scale .6s ease,filter .6s ease}
.aes-sp.dim{filter:brightness(.8) saturate(.85)}
.aes-sp.spk{scale:1.025;filter:brightness(1.05)}
.aes-ghost{position:absolute;transform:translateX(-50%);pointer-events:none;animation:aes-out .7s ease forwards}
.aes-ghost .aes-fig{height:100%}.aes-ghost img{height:100%;width:auto;display:block}
@keyframes aes-out{to{opacity:0}}
@keyframes aes-in{from{opacity:0}}
@keyframes aes-join{from{opacity:0;translate:var(--from,0) 0}}
@keyframes aes-breath{0%,100%{scale:1 1}50%{scale:calc(1 - .003*var(--aes-m)) calc(1 + .011*var(--aes-m))}}
@keyframes aes-sway{0%,100%{rotate:calc(-.3deg*var(--aes-m))}50%{rotate:calc(.3deg*var(--aes-m))}}
@keyframes aes-drift{from{translate:calc(-1*var(--d)) 0}to{translate:var(--d) 0}}
@keyframes aes-settle{from{scale:1.06}to{scale:1}}
.aes-sp.fadein .aes-fig{animation:aes-in .7s ease}
.aes-sp.join{animation:aes-join .9s cubic-bezier(.2,.7,.3,1)}
.aes[data-motion=on] .aes-fig img{transform-origin:50% var(--feet,100%);animation:aes-breath var(--bd,4.4s) ease-in-out var(--bdl,0s) infinite,aes-sway var(--sd,8s) ease-in-out var(--sdl,0s) infinite}
.aes[data-motion=on] .aes-bg{scale:calc(1.03 + .015*var(--aes-m));--d:calc(.45%*var(--aes-m));animation:aes-drift 26s ease-in-out infinite alternate}
.aes[data-motion=on] .aes-layer{--d:calc(1.1%*var(--aes-m));animation:aes-drift 26s ease-in-out infinite alternate}
.aes[data-motion=on] .aes-cam.settle{animation:aes-settle 2.8s cubic-bezier(.2,.6,.3,1)}
.aes-cam{translate:var(--lean,0) 0;transition:translate 1.6s cubic-bezier(.3,.1,.3,1),transform var(--mv,2.6s) var(--mve,cubic-bezier(.45,.05,.25,1))}
@keyframes aes-talk{0%,100%{translate:0 0}20%{translate:0 -.5%}35%{translate:0 .1%}55%{translate:0 -.35%}70%{translate:0 0}85%{translate:0 -.25%}}
.aes[data-motion=on] .aes-sp.talk .aes-fig{animation:aes-talk 1.15s ease-in-out infinite}
@keyframes aes-leave{to{opacity:0;translate:var(--to,0) 0}}
.aes-ghost.leave{animation:aes-leave .9s cubic-bezier(.5,0,.8,.4) forwards}
.aes-sh{transform-origin:50% 50%;transition:transform .6s}
.aes-glow,.aes-wrap{position:absolute;inset:0;pointer-events:none;mix-blend-mode:screen;opacity:0;transition:opacity .8s}
.aes-glow{background:radial-gradient(circle at var(--lx) var(--ly),rgb(var(--lc)/.55),rgb(var(--lc)/.18) 22%,transparent 55%)}
.aes-wrap{background:radial-gradient(circle at var(--lx) var(--ly),rgb(var(--lc)/.22),transparent 45%)}
.aes-finish{position:absolute;inset:0;pointer-events:none;z-index:800}
.aes-finish::before{content:'';position:absolute;inset:0;background:radial-gradient(ellipse 75% 70% at 50% 48%,transparent 55%,rgb(0 0 0/calc(.55*var(--fin,.5))) 100%)}
.aes-finish::after{content:'';position:absolute;inset:-50%;opacity:calc(.16*var(--fin,.5));mix-blend-mode:overlay;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1.4 -.2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
@keyframes aes-grain{0%{translate:0 0}20%{translate:-3% 2%}40%{translate:2% -4%}60%{translate:-4% -1%}80%{translate:3% 3%}100%{translate:0 0}}
.aes[data-motion=on] .aes-finish::after{animation:aes-grain .9s steps(5) infinite}
.aes.full .aes-glow,.aes.full .aes-wrap{display:none}
@media (prefers-reduced-motion:reduce){.aes .aes-finish::after,.aes-sp.talk .aes-fig{animation:none!important}}
@media (prefers-reduced-motion:reduce){.aes .aes-fig img,.aes .aes-bg,.aes .aes-layer,.aes .aes-cam,.aes-sp{animation:none!important}}
.aes-msg[hidden]{display:none}
.aes-msg{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:20px;color:#fff9;font:15px sans-serif;pointer-events:none}
`;
function injectCss(doc) {
    if (doc.getElementById('aes-css')) return;
    const s = doc.createElement('style'); s.id = 'aes-css'; s.textContent = CSS; doc.head.append(s);
}

/* ---------- the stage ---------- */

let stageCount = 0;
export class Stage {
    /**
     * @param {HTMLElement} root  element to draw into (sized by the caller)
     * @param {object} opt  { interactive, onSelect(key), onMove(key, {x, f}), onHorizon(v) }
     */
    constructor(root, opt = {}) {
        injectCss(root.ownerDocument);
        this.root = root; this.opt = opt; this.id = ++stageCount;
        this.scene = { bg: null, blur: 4, cast: [] };
        this.items = []; this.bgA = null; this.hz = .9; this.front = 0; this.bgUrl = null; this.full = null;
        root.classList.add('aes');
        root.classList.toggle('interactive', !!opt.interactive);
        root.innerHTML = `<div class="aes-cam"><div class="aes-bg"><img alt=""><img alt=""><div class="aes-glow"></div></div><div class="aes-layer"></div><div class="aes-wrap"></div></div><img class="aes-full" alt=""><div class="aes-finish"></div>
            <div class="aes-hz" tabindex="0" role="slider" aria-label="Horizon (eye level)"><span></span></div><div class="aes-msg" hidden></div>
            <svg class="aes-fx" width="0" height="0" style="position:absolute" aria-hidden="true"></svg>`;
        this.$ = s => root.querySelector(s);
        let rw = 0, rh = 0;
        this.ro = new ResizeObserver(() => {
            const w = root.clientWidth, h = root.clientHeight;
            if (Math.abs(w - rw) < 2 && Math.abs(h - rh) < 2) return;
            rw = w; rh = h; this.layout(); this.draw(false);
        });
        this.ro.observe(root);
        if (opt.interactive) this.wire();
        this.wireHorizon();
    }
    destroy() { this.ro.disconnect(); this.root.innerHTML = ''; this.root.classList.remove('aes', 'interactive', 'full', 'showhz'); }

    /** Show a scene. Resolves once its images are measured and drawn. */
    async set(scene) {
        const token = this.token = {};
        const urls = [scene.bg?.url, ...scene.cast.map(c => c.url)].filter(Boolean);
        const an = await Promise.all(urls.map(analyze));
        if (token !== this.token) return; // a newer scene arrived meanwhile
        const A = new Map(urls.map((u, i) => [u, an[i]]));
        this.scene = scene;
        this.bgA = scene.bg ? A.get(scene.bg.url) : null;
        const cast = scene.cast.filter(c => A.get(c.url));
        // a full (non-transparent) image is shown on its own, without a background
        const full = cast.find(c => !isSprite(A.get(c.url)));
        this.full = full ? full.url : null;
        const keys = this.items.map(i => i.key + i.url).join('|');
        this.items = full ? [] : cast.map(c => ({ ...c, a: A.get(c.url), cal: c.cal?.top != null ? c.cal : guessCal(A.get(c.url)), height: c.height || DEFAULT_HEIGHT }));
        this.layout();
        this.draw(keys !== this.items.map(i => i.key + i.url).join('|'));
    }

    /* geometry */
    size() { return { W: this.root.clientWidth || 16, H: this.root.clientHeight || 9 }; }
    /** Bloom from the background's brightest spot, and the camera leaning toward whoever is speaking. */
    drawLight() {
        const root = this.root, sc = this.scene, b = this.bgA;
        const glow = root.querySelector('.aes-glow'), wrap = root.querySelector('.aes-wrap');
        if (b && sc.bloom !== false && !root.classList.contains('full')) {
            const g = this.cover();
            const x = (b.hi.u * g.dw + g.ox) / g.W * 100, y = (b.hi.v * g.dh + g.oy) / g.H * 100;
            // only a genuinely bright highlight blooms; a flat, dim scene gets little or none
            const k = clamp((b.hi.lum - .62) / .3, 0, 1) * clamp((b.hi.lum - b.lum) / .3, 0, 1);
            const lc = b.hi.c.map(v => Math.round(v + (255 - v) * .3)).join(' ');
            for (const el of [glow, wrap]) { el.style.setProperty('--lx', x.toFixed(1) + '%'); el.style.setProperty('--ly', y.toFixed(1) + '%'); el.style.setProperty('--lc', lc); }
            glow.style.opacity = (k * .9).toFixed(2); wrap.style.opacity = (k * .8).toFixed(2);
        } else { glow.style.opacity = 0; wrap.style.opacity = 0; }
        // lean: the camera shifts a little toward the speaker, like cutting between people
        const sp = sc.focus !== false && this.items.length > 1 ? this.items.find(it => it.key === sc.speaker) : null;
        const m = { off: 0, subtle: 1, lively: 1.8 }[sc.motion ?? 'subtle'] ?? 1;
        root.querySelector('.aes-cam').style.setProperty('--lean', sp && m ? (clamp((50 - sp.x) * .04, -1, 1) * Math.min(m, 1.4)).toFixed(2) + '%' : '0%');
    }
    /** Camera direction. 'close' frames one or two characters from just above the head to the thighs, as tight as
        fits; anything else is the full stage. While a character is selected or the horizon is shown it stays wide. */
    frameShot() {
        const cam = this.$('.aes-cam'), items = this.items, n = items.length;
        const close = this.scene.shot === 'close' && (this.scene.motion ?? 'subtle') !== 'off' && (n === 1 || n === 2) && this.scene.sel == null && !this.hzOn;
        let z = 1, tx = 0, ty = 0;
        const aim = this.aim();
        if (aim) ({ z, tx, ty } = aim);
        else if (close) {
            const bx = items.map(it => this.box(it));
            const top = Math.min(...bx.map(b => b.y0)) - .06, cut = Math.max(...bx.map(b => b.y0 + (b.y1 - b.y0) * .55));
            const x0 = Math.min(...bx.map(b => b.x0)), x1 = Math.max(...bx.map(b => b.x1));
            z = clamp(Math.min(1 / Math.max(.1, cut - top), 1 / Math.max(.1, (x1 - x0) * .9)), 1, 1.7);
            const ox = .5, oy = .85; // .aes-cam's transform-origin
            // centre them and keep the heads near the top, without ever showing past the edge of the picture
            tx = clamp(.5 - ox - z * ((x0 + x1) / 2 - ox), -(z - 1) * (1 - ox), (z - 1) * ox);
            ty = clamp(-oy - z * (top - oy), -(z - 1) * (1 - oy), (z - 1) * oy);
        }
        cam.style.transform = z > 1.05 ? `translate(${(tx * 100).toFixed(2)}%,${(ty * 100).toFixed(2)}%) scale(${z.toFixed(3)})` : 'translate(0%,0%) scale(1)';
    }
    /** Director cam (pop-out): glide to part of one or more characters over `ms`, or back to the scene's own shot with null.
        step: { keys, part: [from, to] of the visible figure (0 = top of the head, 1 = lowest visible point), inset: covered at the bottom } */
    direct(step, ms, pan) {
        const st = this.$('.aes-cam').style;
        this.step = step;
        if (ms) st.setProperty('--mv', Math.round(ms) + 'ms'); else st.removeProperty('--mv');
        if (pan) st.setProperty('--mve', 'cubic-bezier(.4,0,.6,1)'); else st.removeProperty('--mve');
        this.frameShot();
    }
    aim() {
        const s = this.step, bx = s ? this.items.filter(it => s.keys.includes(it.key)).map(it => this.box(it)) : [];
        if (!bx.length) return null;
        const at = (b, f) => b.y0 + (Math.min(1, b.y1) - b.y0) * f;
        const top = Math.min(...bx.map(b => at(b, s.part[0]))), end = Math.max(...bx.map(b => at(b, s.part[1])));
        const x0 = Math.min(...bx.map(b => b.x0)), x1 = Math.max(...bx.map(b => b.x1)), room = 1 - (s.inset || 0);
        const z = clamp(Math.min(room / Math.max(.05, end - top), 1 / Math.max(.05, (x1 - x0) * .75)), 1, 2.4);
        const ox = .5, oy = .85; // .aes-cam's transform-origin
        return { z, tx: clamp(.5 - ox - z * ((x0 + x1) / 2 - ox), -(z - 1) * (1 - ox), (z - 1) * ox),
            ty: clamp(room / 2 - oy - z * ((top + end) / 2 - oy), -(z - 1) * (1 - oy), (z - 1) * oy) };
    }
    cover() {
        const { W, H } = this.size(), ar = this.bgA?.ar || 16 / 9;
        const s = Math.max(W / ar, H), dw = ar * s, dh = s;
        return { W, H, dw, dh, ox: (W - dw) / 2, oy: (H - dh) / 2 };
    }
    /** Real horizon of the background, as a fraction of the frame from the bottom. */
    bgHorizon() {
        const h = this.scene.bg?.horizon;
        if (!this.bgA || h == null) return null;
        const g = this.cover(); return 1 - (h * g.dh + g.oy) / g.H;
    }
    /** Visible figure in frame fractions (y from the top). */
    box(it) {
        const { W, H } = this.size(), B = body(it.cal);
        const h = it.h / 100, wf = h * H * it.a.ar / W, cx = it.x / 100;
        const y1 = 1 - it.y / 100, y0 = y1 - h;
        return { x0: cx - wf / 2, x1: cx + wf / 2, y0: y0 + it.cal.top * h, y1: y0 + Math.min(1, B.feetV) * h, cx, wf };
    }
    localStats(it) {
        const b = this.bgA; if (!b?.d) return null;
        const g = this.cover(), B = this.box(it), pad = B.wf * .3;
        let x0 = clamp(B.x0 - pad, 0, 1), x1 = clamp(B.x1 + pad, 0, 1), y0 = clamp(B.y0, 0, 1), y1 = clamp(B.y1, 0, 1);
        if (x1 - x0 < .02 || y1 - y0 < .02) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
        const toU = x => (x * g.W - g.ox) / g.dw, toV = y => (y * g.H - g.oy) / g.dh;
        const i0 = clamp(Math.floor(toU(x0) * b.w), 0, b.w - 1), i1 = clamp(Math.ceil(toU(x1) * b.w), 1, b.w);
        const j0 = clamp(Math.floor(toV(y0) * b.h), 0, b.h - 1), j1 = clamp(Math.ceil(toV(y1) * b.h), 1, b.h);
        const S = [0, 0, 0], ls = [], px = [];
        for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
            const k = (j * b.w + i) * 4, c = [b.d[k] / 255, b.d[k + 1] / 255, b.d[k + 2] / 255];
            S[0] += c[0]; S[1] += c[1]; S[2] += c[2]; const l = luma(c); ls.push(l); px.push([l, c]);
        }
        const n = ls.length || 1, m = S.map(v => v / n), lum = luma(m);
        let sd = 0; for (const l of ls) sd += (l - lum) ** 2; sd = Math.sqrt(sd / n);
        // black level of the scene around the character: darkest ~5% of the sampled pixels
        px.sort((a, b2) => a[0] - b2[0]);
        const dk = px.slice(0, Math.max(1, Math.round(px.length * .05))), dc = [0, 0, 0];
        for (const [, c] of dk) { dc[0] += c[0]; dc[1] += c[1]; dc[2] += c[2]; }
        return { m, lum, sd, dark: dc.map(v => v / dk.length) };
    }

    /* layout: eye-level camera at CAM cm. A character whose feet are at frame height f
       (from the bottom) appears (horizon - f) * height / CAM tall. */
    place(it) {
        const B = body(it.cal);
        const S = Math.max(.02, (this.hz - it.f) * it.height / CAM) * ((it.look?.size ?? 100) / 100);
        const h = S / B.bodyV;
        it.h = h * 100;
        it.y = (it.f - (1 - B.feetV) * h) * 100;
    }
    layout() {
        const items = this.items; if (!items.length) return;
        const n = items.length, { W, H } = this.size();
        const maxH = Math.max(...items.map(i => i.height));
        let vis = .86 - Math.min(3, n - 1) * .04;
        // shrink everyone together if the group would not fit side by side
        const cap = n > 1 ? 1 / n : .8; let fit = 1;
        for (const it of items) { const B = body(it.cal); const S = vis * it.height / maxH; const wf = S / B.bodyV * it.a.ar * H / W * .75; fit = Math.min(fit, cap / wf); }
        vis *= Math.min(1, fit);
        const real = this.bgHorizon(), span = vis * CAM / maxH;
        let f, Hh;
        if (real != null) { Hh = real; f = Hh - span; } else { f = GROUND; Hh = f + span; }
        // cropped images: step the whole group closer until every cut edge is below the frame
        const fixed = items.filter(i => !i.pos);
        for (let k = 0; k < 400; k++) {
            const bad = fixed.some(it => {
                if (it.cal.feet != null) return false;
                const B = body(it.cal), h = (Hh - f) * it.height / CAM / B.bodyV;
                return f - (1 - B.feetV) * h > .002;
            });
            if (!bad) break; f -= .01; if (real == null) Hh = f + span;
        }
        this.hz = Hh; this.baseF = f;
        const side = this.bgA && this.bgA.hi.u > .5 ? -1 : 1;
        items.forEach((it, i) => {
            if (it.pos) { it.x = it.pos.x; it.f = Math.min(it.pos.f, Hh - .06); }
            else { it.f = f; it.x = n === 1 ? 50 + side * 8 : 50 + (((i + 1) / (n + 1)) * 100 - 50) * .92; }
            this.place(it);
        });
        this.face();
        items.forEach(it => this.autoLight(it));
    }
    // characters on the left look right, on the right look left; a lone character looks toward the centre
    face() {
        const items = this.items, n = items.length;
        for (const it of items) {
            if (it.flip === true || it.flip === false) { it.flipped = it.flip; continue; }
            const c = it.cal;
            if (c.facing === 'front' || !c.facing || c.noflip) { it.flipped = false; continue; }
            let want = null;
            if (n === 1) want = it.x < 50 ? 'right' : 'left';
            else if (it.x < 47) want = 'right'; else if (it.x > 53) want = 'left';
            else { const l = items.filter(o => o.x < it.x).length, r = items.filter(o => o.x > it.x).length; want = l > r ? 'left' : r > l ? 'right' : null; }
            it.flipped = want ? c.facing !== want : false;
        }
    }
    autoLight(it) {
        const b = this.bgA, look = it.look || {};
        let L = { br: 100, sat: 100, match: 0, light: 0, rim: 0, haze: 0, grain: 0, soft: 0, shadow: it.cal.feet == null ? 0 : 40 };
        if (b) {
            const st = this.localStats(it) || { lum: .4 };
            L = {
                br: 100, sat: 105, match: 60, light: 55, haze: 70, soft: 30,
                // smoother than the background (e.g. a painting on a photo) -> more grain
                grain: Math.round(clamp(12 + (b.det - it.a.det) * 500, 5, 40)),
                rim: Math.round(clamp((luma(b.hi.c.map(v => v / 255)) - st.lum) * 150, 15, 75)),
                shadow: it.cal.feet == null ? 0 : (st.lum > .35 ? 45 : 60),
            };
        }
        it.auto = L;
        for (const k of LOOK_KEYS) if (k !== 'size') it[k] = look[k] ?? L[k];
        it.size = look.size ?? 100;
    }
    grade(it) {
        // characters placed further back get extra haze, like real distance
        const haze = Math.min(100, it.haze + (it.dh || 0) * 35);
        const L = (it.match || it.light || haze) ? this.localStats(it) : null, a = it.a;
        const sl = [1, 1, 1], ic = [0, 0, 0];
        if (!L) return { sl, ic };
        if (it.match || it.light) {
            const aL = it.light / 100, aC = it.match / 100 * .6, Ls = Math.max(.03, a.lum), Lb = Math.max(.02, L.lum);
            let Lt = Ls + aL * (Lb - Ls);
            Lt = Math.max(Lt, Math.min(Ls, Lb * 1.15), Ls * .6);
            const k = Math.min(Lt / Ls, 1.08);
            const ct = clamp(1 + aL * (L.sd / Math.max(.04, a.sd) - 1), .85, 1.2);
            let g = [0, 1, 2].map(c => clamp(1 + aC * ((L.m[c] / Lb) / (Math.max(.01, a.mean[c]) / Ls) - 1), .88, 1.15));
            const gl = luma(g); g = g.map(v => v / gl);
            for (let c = 0; c < 3; c++) { sl[c] = ct * g[c] * k; ic[c] = a.mean[c] * (1 - ct) * g[c] * k; }
        }
        // haze: raise the character's blacks toward the scene's blacks (never darkens)
        if (haze) for (let c = 0; c < 3; c++) {
            const gd = a.dark[c] * sl[c] + ic[c];
            const l = clamp(haze / 100 * (L.dark[c] - gd) / Math.max(.05, 1 - gd), 0, .45);
            sl[c] *= 1 - l; ic[c] = ic[c] * (1 - l) + l;
        }
        return { sl, ic };
    }

    /* drawing */
    draw(rebuild = true) {
        const root = this.root, sc = this.scene;
        // background, cross-faded
        const bgUrl = sc.bg?.url || null;
        const imgs = root.querySelectorAll('.aes-bg img');
        if (bgUrl !== this.bgUrl) {
            this.bgUrl = bgUrl;
            const cur = imgs[this.front], next = imgs[1 - this.front];
            if (bgUrl) {
                next.onload = () => {
                    if (this.bgUrl !== bgUrl) return;
                    next.classList.add('on'); cur.classList.remove('on'); this.front = 1 - this.front;
                    // the camera settles into a new location
                    const cam = this.$('.aes-cam'); cam.classList.remove('settle'); void cam.offsetWidth; cam.classList.add('settle');
                };
                next.src = bgUrl;
            } else imgs.forEach(i => i.classList.remove('on'));
        }
        const { W } = this.size();
        const blur = (sc.blur ?? 4) * W / 1200;
        imgs.forEach(i => { i.style.filter = blur > 0 ? `blur(${blur.toFixed(1)}px)` : ''; });
        this.$('.aes-bg').classList.toggle('blurred', blur > 0);
        // a full scene image replaces everything
        root.classList.toggle('full', !!this.full);
        if (this.full) this.$('.aes-full').src = this.full;
        const msg = this.$('.aes-msg');
        msg.hidden = !!(bgUrl || this.items.length || this.full);
        msg.textContent = this.opt.emptyText || 'Nothing on stage yet';
        // motion: off, subtle (1) or lively (1.8)
        const m = { off: 0, subtle: 1, lively: 1.8 }[sc.motion ?? 'subtle'] ?? 1;
        root.dataset.motion = m ? 'on' : 'off';
        root.style.setProperty('--aes-m', m);
        root.style.setProperty('--fin', ((sc.finish ?? 50) / 100).toFixed(2));
        if (rebuild) {
            const p = `aes${this.id}_`, layer = this.$('.aes-layer');
            // what was on stage before: to slide newcomers in and dissolve changed images
            const before = new Map([...layer.querySelectorAll('.aes-sp')].map(e => [e.dataset.key, e]));
            const first = !this.drawn; this.drawn = true;
            // whoever left walks out toward the nearer edge
            if (!first && m) for (const [key, old] of before) {
                if (this.items.some(it => it.key === key)) continue;
                const g = old.cloneNode(true), x = parseFloat(old.style.left) || 50;
                g.className = 'aes-ghost leave'; g.removeAttribute('data-i');
                g.style.setProperty('--to', (x < 50 ? -1 : 1) * Math.round(this.size().W * .15) + 'px');
                g.querySelector('img').style.filter = old.querySelector('img').style.filter.replace(/url\([^)]*\)\s*/, '');
                g.querySelector('.aes-fig').style.animation = 'none';
                layer.after(g); setTimeout(() => g.remove(), 950);
            }
            layer.innerHTML = this.items.map((it, z) => `<div class="aes-sp" data-key="${esc(it.key)}" data-i="${z}" style="z-index:${z + 1}"><div class="aes-sh"></div><div class="aes-fig"><img src="${esc(it.url)}" alt="" draggable="false"></div></div>`).join('');
            const { W: lw } = this.size();
            this.items.forEach((it, i) => {
                const el = layer.querySelectorAll('.aes-sp')[i], old = before.get(it.key);
                // each character breathes and sways on their own rhythm
                const h = [...it.key].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
                const img = el.querySelector('img');
                img.style.setProperty('--bd', (3.9 + (h % 100) / 100 * 1.2).toFixed(2) + 's');
                img.style.setProperty('--bdl', -((h >> 3) % 40) / 10 + 's');
                img.style.setProperty('--sd', (7 + ((h >> 5) % 100) / 100 * 3).toFixed(2) + 's');
                img.style.setProperty('--sdl', -((h >> 7) % 60) / 10 + 's');
                img.style.setProperty('--feet', ((it.cal.feet ?? 1) * 100).toFixed(1) + '%');
                if (first || !m) return;
                if (!old) {
                    // a newcomer walks in from the nearer side
                    el.style.setProperty('--from', (it.x < 50 ? -1 : 1) * Math.round(lw * .12) + 'px');
                    el.classList.add('join');
                } else if (old.querySelector('img').getAttribute('src') !== it.url) {
                    // a different image (outfit change): dissolve from the old one
                    const g = old.cloneNode(true);
                    g.className = 'aes-ghost'; g.removeAttribute('data-i');
                    g.querySelector('img').style.filter = old.querySelector('img').style.filter.replace(/url\([^)]*\)\s*/, '');
                    layer.prepend(g); setTimeout(() => g.remove(), 750);
                    el.classList.add('fadein');
                }
            });
            /* One filter per character, all inside the figure's own outline:
               grade (colour/light/haze) -> inner rim light on the lit side -> grain -> softened alpha edge */
            this.$('.aes-fx').innerHTML = this.items.map((it, i) => `<filter id="${p}${i}" color-interpolation-filters="sRGB" x="0" y="0" width="1" height="1">
                <feComponentTransfer in="SourceGraphic" result="g"><feFuncR type="linear"/><feFuncG type="linear"/><feFuncB type="linear"/></feComponentTransfer>
                <feOffset in="SourceAlpha" class="ro" result="o"/>
                <feComposite in="SourceAlpha" in2="o" operator="out" result="edge"/>
                <feGaussianBlur in="edge" class="rb" result="eb"/>
                <feComposite in="eb" in2="SourceAlpha" operator="in" result="ebin"/>
                <feFlood class="rf" result="fc"/>
                <feComposite in="fc" in2="ebin" operator="in" result="rim"/>
                <feBlend in="rim" in2="g" mode="screen" result="lit"/>
                <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="1" seed="${i + 1}" result="n"/>
                <feColorMatrix in="n" type="matrix" values=".33 .33 .33 0 0  .33 .33 .33 0 0  .33 .33 .33 0 0  0 0 0 0 1" result="ng"/>
                <feComposite in="lit" in2="ng" operator="arithmetic" k1="0" k2="1" class="gn" result="gr"/>
                <feGaussianBlur in="SourceAlpha" class="sb" result="sa"/>
                <feComposite in="gr" in2="sa" operator="in"/>
            </filter>`).join('');
        }
        this.items.forEach((it, i) => this.applyItem(it, i));
        this.drawHz();
        this.drawLight();
        this.frameShot();
    }
    applyItem(it, i) {
        const el = this.root.querySelectorAll('.aes-sp')[i]; if (!el) return;
        const b = this.bgA, fid = `aes${this.id}_${i}`;
        el.style.left = it.x + '%'; el.style.bottom = it.y + '%'; el.style.height = it.h + '%';
        el.classList.toggle('on', this.scene.sel != null && it.key === this.scene.sel);
        // speaker focus: whoever spoke last steps forward a touch, the others dim a little
        const sp = this.scene.focus !== false && this.items.length > 1 && this.items.some(x => x.key === this.scene.speaker) ? this.scene.speaker : null;
        el.classList.toggle('spk', sp != null && it.key === sp);
        el.classList.toggle('dim', sp != null && it.key !== sp);
        el.style.zIndex = sp != null && it.key === sp ? 50 : i + 1;
        el.classList.toggle('talk', this.scene.talking != null && it.key === this.scene.talking);
        // depth: how far behind the group's ground line this character was moved (0 = with the group)
        it.dh = it.pos && this.baseF != null ? clamp((it.f - this.baseF) / Math.max(.05, this.hz - this.baseF), 0, 1) : 0;
        el.querySelector('.aes-fig').style.transform = it.flipped ? 'scaleX(-1)' : '';
        const G = this.grade(it), f = this.root.querySelector('#' + fid);
        if (f) {
            f.querySelectorAll('feFuncR,feFuncG,feFuncB').forEach((e, c) => { e.setAttribute('slope', G.sl[c].toFixed(3)); e.setAttribute('intercept', G.ic[c].toFixed(3)); });
            const { H } = this.size();
            const px = Math.max(50, it.h / 100 * H || 500) / 700; // effects scale with how big the character is drawn
            // inner rim: a band just inside the outline on the side facing the scene's brightest light
            let ux = 0, uy = -1;
            if (b) {
                const g = this.cover(), B = this.box(it);
                const lx = b.hi.u * g.dw + g.ox, ly = b.hi.v * g.dh + g.oy;
                const vx = lx - B.cx * g.W, vy = ly - (B.y0 + B.y1) / 2 * g.H, m = Math.hypot(vx, vy) || 1;
                ux = vx / m; uy = vy / m;
                // the ground shadow falls away from the light, longer when the light is to the side
                el.querySelector('.aes-sh').style.transform = `translateX(${(-ux * 22).toFixed(1)}%) scaleX(${(1 + Math.abs(ux) * .55).toFixed(2)})`;
                if (it.flipped) ux = -ux;
            }
            const w = clamp((1 + it.rim / 100 * 5) * px, .6, 12);
            const hc = b ? b.hi.c.map(v => v / 255) : [1, 1, 1];
            const lt = hc.map(v => Math.round((v + (1 - v) * .35) * 255));
            const ro = f.querySelector('.ro'); ro.setAttribute('dx', (-ux * w).toFixed(2)); ro.setAttribute('dy', (-uy * w).toFixed(2));
            f.querySelector('.rb').setAttribute('stdDeviation', (w * .5).toFixed(2));
            const rf = f.querySelector('.rf'); rf.setAttribute('flood-color', `rgb(${lt})`); rf.setAttribute('flood-opacity', (it.rim / 100).toFixed(2));
            // grain: centred noise added to the colour
            const gn = f.querySelector('.gn'), amt = it.grain / 100 * .22;
            gn.setAttribute('k3', amt.toFixed(3)); gn.setAttribute('k4', (-amt / 2).toFixed(3));
            f.querySelector('.sb').setAttribute('stdDeviation', (it.soft / 100 * 1.6 * px).toFixed(2));
        }
        const soft = it.dh ? ` blur(${(it.dh * 1.4 * Math.max(.5, it.h / 100 * this.size().H / 700)).toFixed(2)}px)` : '';
        el.querySelector('img').style.filter = `url(#${fid}) brightness(${it.br}%) saturate(${it.sat}%)${soft}`;
        const sh = el.querySelector('.aes-sh'), c = it.cal;
        sh.style.bottom = ((1 - (c.feet ?? 1)) * 100 - 3.5) + '%'; sh.style.opacity = c.feet == null ? 0 : (it.shadow / 100).toFixed(2);
    }

    /* horizon marker (panel only) */
    showHorizon(on) { this.hzOn = on; this.drawHz(); this.frameShot(); }
    drawHz() {
        const hz = this.$('.aes-hz'), real = this.bgHorizon();
        this.root.classList.toggle('showhz', !!this.hzOn && !!this.bgA && !this.full);
        hz.classList.toggle('unset', real == null);
        const y = real != null ? real : clamp(this.hz, .05, .95);
        hz.style.top = ((1 - y) * 100) + '%';
        hz.querySelector('span').textContent = real != null ? 'Horizon · eye level (drag)' : 'Drag to set the horizon';
    }
    setHorizonFromFrame(yTop) {
        if (!this.bgA || !this.scene.bg) return;
        const g = this.cover();
        this.scene.bg.horizon = clamp((yTop * g.H - g.oy) / g.dh, -.5, 1.5);
        this.layout(); this.draw(false);
    }
    wireHorizon() {
        const hz = this.$('.aes-hz');
        const done = () => this.opt.onHorizon?.(this.scene.bg?.horizon ?? null);
        hz.addEventListener('pointerdown', e => {
            e.preventDefault(); e.stopPropagation(); hz.setPointerCapture(e.pointerId);
            const R = this.root.getBoundingClientRect();
            const mv = ev => this.setHorizonFromFrame(clamp((ev.clientY - R.top) / R.height, .02, .98));
            const up = () => { hz.removeEventListener('pointermove', mv); hz.removeEventListener('pointerup', up); hz.removeEventListener('pointercancel', up); done(); };
            mv(e); hz.addEventListener('pointermove', mv); hz.addEventListener('pointerup', up); hz.addEventListener('pointercancel', up);
        });
        hz.addEventListener('keydown', e => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); e.stopPropagation();
            const y = 1 - (this.bgHorizon() ?? this.hz);
            this.setHorizonFromFrame(clamp(y + (e.key === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? .02 : .005), .02, .98));
            done();
        });
    }

    /* dragging characters (panel only) */
    wire() {
        const layer = this.$('.aes-layer');
        layer.addEventListener('pointerdown', e => {
            const el = e.target.closest('.aes-sp');
            if (!el) { this.opt.onSelect?.(null); return; }
            const it = this.items[+el.dataset.i]; if (!it) return;
            this.opt.onSelect?.(it.key);
            const R = this.root.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
            let moved = false, px = sx, py = sy, rx = it.x, rf = it.f;
            el.setPointerCapture(e.pointerId); el.classList.add('drag');
            const mv = ev => {
                if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
                moved = true;
                // step by step, because the camera may still be pulling back while the drag starts
                const k = layer.getBoundingClientRect().width / layer.offsetWidth || 1;
                rx += (ev.clientX - px) / (R.width * k) * 100; rf -= (ev.clientY - py) / (R.height * k); px = ev.clientX; py = ev.clientY;
                it.x = clamp(rx, -30, 130); it.f = Math.min(rf, this.hz - .06); it.pos = { x: it.x, f: it.f };
                this.place(it); this.face(); this.items.forEach((x, j) => this.applyItem(x, j));
                el.classList.remove('join');
            };
            const up = () => {
                el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
                el.classList.remove('drag');
                if (moved) this.opt.onMove?.(it.key, { x: +it.x.toFixed(2), f: +it.f.toFixed(4) });
            };
            el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
            e.preventDefault();
        });
    }
}
