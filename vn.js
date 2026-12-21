// Visual novel mode: turns a reply into short beats to click through.
// A beat is { k: 'say'|'cap', who: id|null, name, runs: [{ q: spoken?, t }] }. The wording is never changed:
// a short "she said" stays with its line as an unspoken run; longer narration becomes captions of its own.

/** Emphasis marks put around <em> text by domText(). */
const EM0 = '\uE000', EM1 = '\uE001';
const QUOTE = /"[^"]*"?|“[^”]*”?|«[^»]*»?|「[^」]*」?/g;
const MAX = 230;

const VERB = '(?:sa(?:id|ys|y)|ask(?:s|ed)?|repl(?:ies|ied|y)|answer(?:s|ed)?|whisper(?:s|ed)?|murmur(?:s|ed)?|mutter(?:s|ed)?|call(?:s|ed)?|shout(?:s|ed)?|yell(?:s|ed)?|add(?:s|ed)?|continue[sd]?|breathe[sd]?|laugh(?:s|ed)?|sigh(?:s|ed)?|tease[sd]?|purr(?:s|ed)?|growl(?:s|ed)?|snap(?:s|ped)?|snarl(?:s|ed)?|hiss(?:es|ed)?|exclaim(?:s|ed)?|declare[sd]?|demand(?:s|ed)?|offer(?:s|ed)?|warn(?:s|ed)?|admit(?:s|ted)?|began|begins?|cr(?:ies|ied|y)|giggle[sd]?|announce[sd]?|agree[sd]?|insist(?:s|ed)?|explain(?:s|ed)?|gasp(?:s|ed)?|grumble[sd]?|quip(?:s|ped)?|huff(?:s|ed)?|scoff(?:s|ed)?|order(?:s|ed)?|told|tells?|spoke|speaks?|finish(?:es|ed)?|repeat(?:s|ed)?|suggest(?:s|ed)?|promise[sd]?|vow(?:s|ed)?|groan(?:s|ed)?|echo(?:es|ed)?|counter(?:s|ed)?|interrupt(?:s|ed)?|urge[sd]?|plead(?:s|ed)?|sang|sings?)';
const NOT_NAMES = /^(?:she|he|they|i|it|you|we|the|a|an|her|his|their|my|your|then|and|but|as|that|this|there|when|while|after|before|with|suddenly|finally|someone|everyone|no|yes|one|softly|quietly)$/i;
const PREP = /(?:^|\s)(?:to|at|toward|towards|for|with|from|of|beside|behind|near|by|on|past|over|against|around|about|than|like|into)\s+$/i;

const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const L = '[\\p{L}\\p{N}]';
const clean = s => s.replace(/[\uE000\uE001]/g, '');
const words = s => (s.match(/[\p{L}\p{N}'’-]+/gu) || []).length;

const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
function sentences(t) {
    const raw = seg ? [...seg.segment(t)].map(x => x.segment) : t.match(/[^.!?…]+[.!?…]*\s*/g) || [t];
    const out = [];
    for (const s of raw) {
        // "Mr. Weasley" is not the end of a sentence
        if (out.length && /\b(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|Lt|Sgt|Capt)\.\s*$/.test(out.at(-1))) out[out.length - 1] += s;
        else out.push(s);
    }
    return out;
}
/** Split text at sentence ends into pieces of at most `max` characters and `per` sentences (a long sentence stays whole). */
function chunks(t, max, per) {
    const out = []; let cur = '', n = 0;
    for (const s of sentences(t)) {
        if (cur && (n >= per || (cur + s).trim().length > max)) { out.push(cur.trim()); cur = ''; n = 0; }
        cur += s; n++;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

/**
 * @param {string} text  plain text, paragraphs separated by new lines
 * @param {object} o
 *   people  [{ id, name }] everyone whose name may appear (id null = no art, e.g. the user's persona)
 *   def     { id, name } the card's own character: speaks any line not given to someone else. null for a narrator.
 *   user    the persona's name, for "you say"
 */
export function toBeats(text, { people = [], def = null, user = '' } = {}) {
    const known = people.filter(p => p.name).map(p => {
        const first = p.name.split(/\s+/)[0], names = [p.name, ...(first.length >= 3 && first !== p.name ? [first] : [])].map(reEsc).join('|');
        return { p, names, any: new RegExp(`(?<!${L})(?:${names})(?!${L})`, 'gu'), tag: new RegExp(`^\\s*[*_]*(?:${names})[*_]*\\s*:\\s*(.+)$`, 'su'),
            verb: new RegExp(`(?<!${L})(?:(?:${names})(?:\\s+(?!(?:and|to|at)\\s)[\\p{Ll}'’-]+){0,2}?\\s+${VERB}|${VERB}\\s+(?:${names}))(?!${L})`, 'u') };
    });
    const anyName = new RegExp(`(?<!${L})(?:(\\p{Lu}[\\p{L}'’-]+(?:\\s\\p{Lu}[\\p{L}'’-]+)?)(?:\\s+\\p{Ll}+ly)?\\s+${VERB}|${VERB}\\s+(\\p{Lu}[\\p{L}'’-]+(?:\\s\\p{Lu}[\\p{L}'’-]+)?))(?!${L})`, 'u');
    const youSay = new RegExp(`(?<!${L})you(?:\\s+\\p{Ll}+ly)?\\s+${VERB}(?!${L})`, 'iu');

    /** "Fleur said" / "said Fleur" right by a line. */
    const attributed = t => {
        if (!t.trim()) return null;
        let best = null, at = Infinity;
        for (const k of known) { const m = k.verb.exec(t); if (m && m.index < at) { at = m.index; best = k.p; } }
        if (best) return best;
        if (user && youSay.test(t)) return known.find(k => k.p.name === user)?.p || { id: null, name: user };
        const m = anyName.exec(t), n = m && (m[1] || m[2]);
        return n && !NOT_NAMES.test(n.split(/\s/)[0]) ? { id: null, name: n } : null;
    };
    /** The first person a sentence is about ("Fleur turned to Apolline" is about Fleur). */
    const subject = t => {
        let best = null, at = Infinity;
        for (const { p, any } of known) {
            if (def && p.name === user) continue; // a character's own reply: the user is only spoken about
            any.lastIndex = 0; let m;
            while ((m = any.exec(t))) if (!PREP.test(t.slice(0, m.index))) { if (m.index < at) { at = m.index; best = p; } break; }
        }
        return best;
    };
    const lastSubject = t => { for (const s of sentences(t).reverse()) { const p = subject(s); if (p) return p; } return null; };

    const all = clean(text), hasQuotes = new RegExp(QUOTE.source).test(all), emStyle = !hasQuotes && text.includes(EM0);
    const beats = []; let recent = [], topic = null; // recent speakers (newest first); who the narration is about
    const spoke = p => { if (p) recent = [p, ...recent.filter(x => x.name !== p.name)].slice(0, 2); };

    for (const rawPara of text.split(/\n+/)) {
        if (!/[\p{L}\p{N}]/u.test(rawPara)) { if (/[?!…]/.test(rawPara) === false) continue; }
        const para = clean(rawPara).trim(); if (!para) continue;
        // pieces: { q, t }
        let pieces = [];
        const script = known.map(k => ({ p: k.p, m: k.tag.exec(para) })).find(x => x.m);
        if (script && !new RegExp(QUOTE.source).test(script.m[1])) pieces = [{ q: true, t: script.m[1].trim(), by: script.p }];
        else if (emStyle) {
            // *she smiles* Hello there: narration is in italics, speech is plain
            for (const m of rawPara.matchAll(/\uE000([^\uE001]*)\uE001?|([^\uE000]+)/g)) { const t = clean(m[0]).trim(); if (t) pieces.push({ q: m[2] != null && /[\p{L}\p{N}?!…]/u.test(t), t }); }
        } else {
            let at = 0;
            for (const m of para.matchAll(QUOTE)) {
                const before = para.slice(at, m.index), inner = m[0].slice(1).replace(/["”»」]$/, '');
                // a quoted word inside a sentence (the so-called "friend") is not speech
                const speech = /[.,!?…—–-]\s*$/.test(inner) || !/["”»」]$/.test(m[0].slice(1)) || !para.slice(0, m.index).trim() || /[,:.!?…—]\s*[*_]*$/.test(para.slice(0, m.index));
                if (!speech || !inner.trim()) continue;
                if (before.trim()) pieces.push({ q: false, t: before.trim() });
                pieces.push({ q: true, t: m[0].trim() }); at = m.index + m[0].length;
            }
            if (para.slice(at).trim()) pieces.push({ q: false, t: para.slice(at).trim() });
        }
        // who says each line
        let here = null;
        pieces.forEach((x, i) => {
            if (!x.q) return;
            const prev = pieces[i - 1]?.q === false ? pieces[i - 1].t : '', next = pieces[i + 1]?.q === false ? pieces[i + 1].t : '';
            const lead = sentences(next)[0] || '', tail = sentences(prev).at(-1) || '';
            const opens = /[,:]\s*$/.test(prev); // Fleur said, "..."
            x.by ||= (opens && attributed(tail)) || (/^\p{Lu}/u.test(next) || /^\p{Ll}/u.test(next) ? attributed(lead) : null)
                || (i > 1 && here && !subject(prev) ? here : null) || attributed(tail) || lastSubject(prev) || subject(lead) || here;
            if (!x.by) {
                if (def) x.by = def;
                else if (/(?<![\p{L}])(?:she|he|they)(?![\p{L}])/iu.test(prev + ' ' + lead)) x.by = topic || recent[0] || null;
                else if (pieces.length === 1 && recent.length === 2) x.by = recent[1]; // a bare line: the two take turns
            }
            here = x.by; spoke(x.by);
        });
        const talk = pieces.filter(x => !x.q).map(x => x.t).join(' ');
        topic = lastSubject(talk) || here || topic;
        // beats: short narration beside a line stays with it
        let cur = null;
        const len = b => b.runs.reduce((n, r) => n + r.t.length, 0);
        const say = by => { cur = { k: 'say', who: by?.id ?? null, name: by?.name || '', runs: [] }; beats.push(cur); };
        pieces.forEach((x, i) => {
            if (x.q) {
                const parts = chunks(x.t, MAX, 99);
                parts.forEach((t, j) => {
                    if (!cur || cur.k !== 'say' || cur.name !== (x.by?.name || '') || cur.full || j > 0 || (cur.runs.some(r => r.q) && len(cur) + t.length > MAX)) say(x.by);
                    cur.runs.push({ q: true, t });
                });
                return;
            }
            const short = words(x.t) <= 7, after = pieces[i - 1]?.q && cur?.k === 'say', then = pieces[i + 1];
            if (short && after) { cur.runs.push({ q: false, t: x.t }); return; }
            if (short && then?.q) { say(then.by); cur.runs.push({ q: false, t: x.t }); return; }
            // `"Hi," Fleur said, setting down her glass and...`: long, so it's a caption of its own
            for (const t of chunks(x.t, MAX, 2)) beats.push(cur = { k: 'cap', who: null, name: '', runs: [{ q: false, t }] });
        });
    }
    return beats;
}

/** Readable text of a drawn chat message (after SillyTavern's own formatting and regex scripts), one paragraph per line. */
export function domText(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll('details,pre,style,script,table,button,select,textarea,svg,img,audio,video,iframe,[hidden]').forEach(x => x.remove());
    c.querySelectorAll('em,i').forEach(x => { x.prepend(EM0); x.append(EM1); });
    c.querySelectorAll('br').forEach(x => x.replaceWith('\n'));
    c.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,blockquote,hr').forEach(x => { x.before('\n'); x.after('\n'); });
    return c.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n\s*/g, '\n').trim();
}
