// src/chemistry/iupac/words.ts
// Wortbausteine der Nomenklatur (IUPAC 2013): Stämme, Multiplikatoren, Lokanten, Elision, Klammern, Ordnung.

const UNITS = ["", "hen", "do", "tri", "tetra", "penta", "hexa", "hepta", "octa", "nona"];
const TENS = ["", "dec", "icos", "triacont", "tetracont", "pentacont", "hexacont", "heptacont", "octacont", "nonacont"];
const SMALL = ["", "meth", "eth", "prop", "but", "pent", "hex", "hept", "oct", "non"];

// Stamm einer Kette mit n C-Atomen ("prop", "hex", "undec", "docos")
export function alkStem(n: number): string {
    if (n < 10) return SMALL[n];
    if (n === 10) return "dec";
    if (n === 20) return "icos";
    const u = n % 10, t = Math.floor(n / 10);
    if (t >= 10) return "";
    let unit = u === 1 ? (t === 1 ? "un" : "hen") : UNITS[u];
    let tens = TENS[t];
    if (!u) return tens;
    if (tens.startsWith("i") && /[aeiou]$/.test(unit)) tens = tens.slice(1);
    return unit + tens;
}

const MULT = ["", "", "di", "tri", "tetra", "penta", "hexa", "hepta", "octa", "nona", "deca", "undeca", "dodeca"];
export const mult = (n: number) => n < MULT.length ? MULT[n] : alkStem(n) + "a";
const MULTK = ["", "", "bis", "tris", "tetrakis", "pentakis", "hexakis", "heptakis", "octakis", "nonakis", "decakis"];
export const multK = (n: number) => n < MULTK.length ? MULTK[n] : alkStem(n) + "akis";

// Lokant als Sortierschlüssel: "4a" > "4", "N" vor allen Zahlen, "2'" nach "2"
export function locKey(l: string): number {
    if (/^[A-Z]/.test(l)) return -100 + (l.length > 1 ? parseFloat(l.slice(1)) / 100 : 0);
    const m = l.match(/^(\d+)([a-z]?)('*)(\(.*\))?/);
    if (!m) return 999;
    return parseInt(m[1]) + (m[2] ? (m[2].charCodeAt(0) - 96) * 0.01 : 0) + m[3].length * 0.001 + (m[4] ? 0.5 : 0);
}
export const sortLocs = (ls: string[]) => [...ls].sort((a, b) => locKey(a) - locKey(b));
export const locList = (ls: string[]) => sortLocs(ls).join(",");

// Vergleich zweier Lokantenlisten (kleinere zuerst): erste Abweichung entscheidet
export function cmpLocs(a: number[], b: number[]): number {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = a[i] ?? Infinity, y = b[i] ?? Infinity;
        if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
}
export const keys = (ls: string[]) => ls.map(locKey).sort((p, q) => p - q);

const VOWEL = /^[aeiouy]/;
// Endung an einen Namen hängen: auslautendes "e" fällt vor Vokal weg ("propane" + "ol" -> "propanol")
export function attach(name: string, ending: string): string {
    if (!ending) return name;
    const first = ending.replace(/^-?[\d,'a-zH()]*-/, "");      // hinter Lokanten
    if (name.endsWith("e") && VOWEL.test(first)) return name.slice(0, -1) + ending;
    return name + ending;
}

// Multiplikator vor einer Endung: "tetra" + "ol" -> "tetrol" (das a fällt vor Vokal weg)
export function multEnding(n: number, ending: string): string {
    const m = mult(n);
    return m.endsWith("a") && VOWEL.test(ending) ? m.slice(0, -1) + ending : m + ending;
}

// Stammhydrid mit Mehrfachbindungen: "but" + [1,3] -> "buta-1,3-diene", "hex" + [1] + [5] -> "hex-1-en-5-yne"
export function hydride(stem: string, enes: string[], ynes: string[], omitLocs = false): string {
    if (!enes.length && !ynes.length) return stem + "ane";
    const toks: { locs: string[]; n: number; w: string }[] = [];
    if (enes.length) toks.push({ locs: enes, n: enes.length, w: "en" });
    if (ynes.length) toks.push({ locs: ynes, n: ynes.length, w: "yn" });
    let out = stem + (toks[0].n > 1 ? "a" : "");
    toks.forEach((t, i) => {
        out += (omitLocs ? "" : `-${locList(t.locs)}-`) + mult(t.n) + t.w;
        const next = toks[i + 1];
        if (next && next.n > 1) out += "e";          // "hex-1-ene-3,5-diyne", aber "hex-1-en-3-yne"
    });
    return out + "e";
}

// Klammern: innerste ( ), dann [ ], dann { }
export function wrap(text: string): string {
    // von-Baeyer-/Spiro- ([2.2.1]) und Fusions-Deskriptoren ([1,2-a], [b,d], [1,3]) sind keine Klammerebene
    const t = text.replace(/\[[\d,'.:\-a-z]*\]/g, m => /[a-z]{2}/.test(m) ? m : "");
    // Tiefe der vorhandenen Klammern; neue Ebene nach ( [ { ( ..., aber nie gleich der äußersten vorhandenen
    let depth = 0, max = 0;
    const top = new Set<string>();
    for (const c of t) {
        if ("([{".includes(c)) { if (depth === 0) top.add(c); depth++; max = Math.max(max, depth); }
        else if (")]}".includes(c)) depth--;
    }
    const cyc = ["(", "[", "{"];
    let k = max % 3;
    for (let i = 0; i < 3 && top.has(cyc[k]); i++) k = (k + 1) % 3;      // alle drei belegt: bleibt bei der Tiefe
    const close = { "(": ")", "[": "]", "{": "}" }[cyc[k]]!;
    return cyc[k] + text + close;
}

// Alphanumerische Ordnung: Lokanten, Stereodeskriptoren, kursive Vorsilben und Satzzeichen zählen nicht
export function alphaKey(text: string): string {
    return text.replace(/-?κ[^-()[\]{}]*/g, "").replace(/\((?:\d+[a-z]?'*[RSEZ],?)+\)-/g, "").replace(/\((?:[RSEZ],?)+\)-/g, "")
        .replace(/\btert-|\bsec-/g, "").replace(/\d+[a-z]?'*H-/g, "").replace(/\bN\d*'*(?=[,-])/g, "")
        .replace(/[^a-zA-Z]/g, "").toLowerCase();
}
