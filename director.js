// Director cam for the pop-out stage: now and then the camera glides in, pans slowly over a character
// (or across the group) and pulls back out. Most of the time the full stage is shown.
// Using the mouse in the window brings the full stage back at once.

const UPPER = [-.05, .46], LOWER = [.52, 1.03], BODY = [-.06, .7], FACE = [-.05, .32]; // parts of the visible figure, 0 = top of the head
const GLIDE = 3400, PAN = 12000;
const pick = a => a[Math.floor(Math.random() * a.length)];

export class Director {
    /** @param {object} opt  { busy(): hold off for now, inset(): fraction of the window covered at the bottom } */
    constructor(stage, opt) {
        this.stage = stage; this.opt = opt;
        this.on = false; this.timer = 0; this.playing = false; this.who = null; this.lastKind = null; this.lastWho = null;
        this.still = matchMedia('(prefers-reduced-motion: reduce)');
    }
    /** Call with every scene shown. */
    update(sc) {
        const on = sc.director === true && (sc.motion ?? 'subtle') !== 'off' && !this.still.matches;
        this.pace = sc.motion === 'lively' ? .75 : 1;
        const place = [sc.bg?.url, ...sc.cast.map(c => c.key + c.url)].join('|');
        const moved = place !== this.place, turn = sc.speaker !== this.speaker;
        this.place = place; this.speaker = sc.speaker;
        if (on !== this.on) {
            this.on = on;
            if (on) this.plan(10000); else { clearTimeout(this.timer); this.playing = false; this.who = null; this.stage.direct(null); }
        } else if (!on) return;
        else if (moved) { this.wide(1800); this.plan(10000); }          // show the new place, arrival or outfit in full
        else if (turn && this.playing && this.who && sc.speaker && sc.speaker !== this.who) { this.wide(2200); this.plan(6000); } // don't stay on someone else
    }
    /** The mouse is in use here: back to the full stage, and wait until it has been still for a while. */
    touch() { if (!this.on) return; if (this.playing) this.wide(900); this.plan(10000); }
    leave() { if (this.on) this.plan(5000); }

    wide(ms) { this.playing = false; this.who = null; this.stage.direct(null, ms); }
    plan(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.next(), ms); }
    rest() { this.playing = false; this.who = null; this.plan((14000 + Math.random() * 9000) * this.pace); }
    next() {
        if (this.opt.busy() || document.hidden || !this.stage.items.length) { this.plan(4000); return; }
        const inset = this.opt.inset();
        this.playing = true;
        this.play(this.choose().map(s => s.keys ? { ...s, inset } : s));
    }
    play([s, ...more]) {
        const ms = s.ms * this.pace;
        this.stage.direct(s.keys ? s : null, ms, s.pan);
        this.timer = setTimeout(() => more.length ? this.play(more) : this.rest(), ms + (more.length ? 250 : 0));
    }
    /** One move, as steps: glide to the start, pan, pull back. Never the same kind twice in a row. */
    choose() {
        const items = [...this.stage.items].sort((a, b) => a.x - b.x), all = items.map(i => i.key), many = all.length > 1;
        const kinds = ['rise', 'fall', 'push', 'pull', ...(many ? ['across', 'across', 'across', 'group'] : ['rise', 'fall'])];
        const kind = this.lastKind = pick(kinds.filter(k => k !== this.lastKind));
        const at = (keys, part, ms, pan) => ({ keys, part, ms, pan }), out = { ms: 4000 };
        if (kind === 'across') {
            const ends = [all[0], all.at(-1)]; if (Math.random() < .5) ends.reverse();
            this.who = null;
            return [at([ends[0]], UPPER, GLIDE), at([ends[1]], UPPER, PAN + 2000 * (all.length - 2), true), out];
        }
        if (kind === 'group') { this.who = null; return [at(all, BODY, PAN * .75, true), out]; }
        // with company, mostly whoever is speaking, otherwise someone other than last time
        const others = all.filter(k => k !== this.lastWho);
        const who = this.who = this.lastWho = all.includes(this.speaker) && Math.random() < .6 ? this.speaker : pick(others.length ? others : all), k = [who];
        if (kind === 'rise') return [at(k, LOWER, GLIDE), at(k, UPPER, PAN, true), out];
        if (kind === 'fall') return [at(k, UPPER, GLIDE), at(k, LOWER, PAN, true), out];
        if (kind === 'push') return [at(k, BODY, GLIDE), at(k, FACE, PAN * .8, true), out];
        return [at(k, FACE, GLIDE), { ms: PAN * .8, pan: true }]; // pull: from the face slowly back to the full stage
    }
}
