// src/chemistry/formula.ts
// Summenformel (Hill) und molare Masse einer Struktur – inklusive üblicher Abkürzungen
// (TBS, OTBS, Boc, Bpin, CO2Me …), damit importierte/abgekürzte Strukturen korrekt zählen.
import { Atom, Bond } from "../types";
import { getImplicitHydrogens } from "../chemistry";
import { isAttachStub } from "../geometry";

// Standard-Atomgewichte (IUPAC, konventionell gerundet)
export const ATOMIC_MASS: Record<string, number> = {
    H: 1.008, D: 2.014, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998,
    Ne: 20.180, Na: 22.990, Mg: 24.305, Al: 26.982, Si: 28.085, P: 30.974, S: 32.06, Cl: 35.45, Ar: 39.95,
    K: 39.098, Ca: 40.078, Sc: 44.956, Ti: 47.867, V: 50.942, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933,
    Ni: 58.693, Cu: 63.546, Zn: 65.38, Ga: 69.723, Ge: 72.630, As: 74.922, Se: 78.971, Br: 79.904, Kr: 83.798,
    Rb: 85.468, Sr: 87.62, Y: 88.906, Zr: 91.224, Nb: 92.906, Mo: 95.95, Ru: 101.07, Rh: 102.91, Pd: 106.42,
    Ag: 107.87, Cd: 112.41, In: 114.82, Sn: 118.71, Sb: 121.76, Te: 127.60, I: 126.90, Xe: 131.29, Cs: 132.91,
    Ba: 137.33, La: 138.91, Ce: 140.12, Pr: 140.91, Nd: 144.24, Sm: 150.36, Eu: 151.96, Gd: 157.25, Tb: 158.93,
    Dy: 162.50, Ho: 164.93, Er: 167.26, Tm: 168.93, Yb: 173.05, Lu: 174.97, Hf: 178.49, Ta: 180.95, W: 183.84,
    Re: 186.21, Os: 190.23, Ir: 192.22, Pt: 195.08, Au: 196.97, Hg: 200.59, Tl: 204.38, Pb: 207.2, Bi: 208.98,
    Th: 232.04, U: 238.03,
};

export type Counts = Record<string, number>;
const f = (s: string): Counts => {
    const c: Counts = {};
    for (const [, el, n] of s.matchAll(/([A-Z][a-z]?)(\d*)/g)) c[el] = (c[el] ?? 0) + (n ? +n : 1);
    return c;
};

// Abkürzungen als Substituenten (was sie im Molekül an Atomen beitragen)
const ABBR: Record<string, Counts> = {
    Me: f("CH3"), Et: f("C2H5"), Pr: f("C3H7"), nPr: f("C3H7"), iPr: f("C3H7"),
    Bu: f("C4H9"), nBu: f("C4H9"), iBu: f("C4H9"), sBu: f("C4H9"), tBu: f("C4H9"),
    Ph: f("C6H5"), Bn: f("C7H7"), Tol: f("C7H7"), Mes: f("C9H11"), Cy: f("C6H11"), Dipp: f("C12H17"),
    Allyl: f("C3H5"), Vinyl: f("C2H3"), Tr: f("C19H15"),
    Ac: f("C2H3O"), Bz: f("C7H5O"), Piv: f("C5H9O"), Boc: f("C5H9O2"), Cbz: f("C8H7O2"), Fmoc: f("C15H11O2"),
    Alloc: f("C4H5O2"), Troc: f("C3H2Cl3O2"), Teoc: f("C6H13O2Si"),
    Ts: f("C7H7O2S"), Ms: f("CH3O2S"), Tf: f("CF3O2S"), Ns: f("C6H4NO4S"),
    TMS: f("C3H9Si"), TES: f("C6H15Si"), TBS: f("C6H15Si"), TBDMS: f("C6H15Si"), TIPS: f("C9H21Si"), TBDPS: f("C16H19Si"),
    PMB: f("C8H9O"), MOM: f("C2H5O"), MEM: f("C4H9O2"), SEM: f("C6H15OSi"), THP: f("C5H9O"),
    Bpin: f("C6H12BO2"), pin: f("C6H12O2"), Cp: f("C5H5"), "Cp*": f("C10H15"), COD: f("C8H12"), acac: f("C5H7O2"),
};
let ABBR_KEYS = Object.keys(ABBR).sort((a, b) => b.length - a.length);

// Eigene Reste aus dem Residues-Ordner (haben Vorrang vor den eingebauten Abkürzungen)
let USER: Record<string, Counts> = {};
export function setUserAbbreviations(m: Record<string, Counts>) {
    USER = m;
    const keys = new Set([...Object.keys(USER), ...Object.keys(ABBR)]);
    ABBR_KEYS = [...keys].sort((a, b) => b.length - a.length || (a in USER ? -1 : 1));
}
export const isBuiltinAbbreviation = (name: string) => name in ABBR;
export const abbreviationKeys = () => ABBR_KEYS;
export function massOf(c: Counts): number | null {
    let m = 0;
    for (const e in c) { if (!ATOMIC_MASS[e]) return null; m += ATOMIC_MASS[e] * c[e]; }
    return m;
}

// Chemable-Labels können Markup (_(2), ^(+)) und Unicode-Hoch/Tiefstellung enthalten
export function cleanLabel(s: string): string {
    return s.replace(/⁠/g, "").replace(/~/g, "")
        .replace(/_\((.*?)\)/g, "$1").replace(/\^\((.*?)\)/g, "")
        .replace(/[₀-₉]/g, c => String(c.charCodeAt(0) - 0x2080))
        .replace(/[⁰¹²³⁴-⁹⁺⁻⊕⊖]/g, "")
        .replace(/[+-]$/, "").replace(/\s+/g, "");
}

// "OTBS" -> O + TBS, "CO2Me" -> C O2 Me, "N(CH3)2" -> N + 2×CH3. null, wenn nicht deutbar
export function parseLabel(label: string): Counts | null {
    const s = cleanLabel(label);
    // Platzhalter (R, Ar = Aryl, nicht Argon, X, Nu, L …) haben keine feste Zusammensetzung
    if (/^(R\d*'*|Ar|Het|X|Y|Nu|E|L|M)$/.test(s)) return null;
    let i = 0;
    const add = (a: Counts, b: Counts, k = 1) => { for (const e in b) a[e] = (a[e] ?? 0) + b[e] * k; };
    const count = () => { const m = /^\d+/.exec(s.slice(i)); if (!m) return 1; i += m[0].length; return +m[0]; };
    function group(): Counts | null {
        const out: Counts = {};
        while (i < s.length && s[i] !== ")") {
            if (s[i] === "(") {
                i++; const g = group(); if (!g || s[i] !== ")") return null; i++;
                add(out, g, count()); continue;
            }
            const ab = ABBR_KEYS.find(k => s.startsWith(k, i));
            if (ab) { i += ab.length; add(out, USER[ab] ?? ABBR[ab], count()); continue; }
            const m = /^[A-Z][a-z]?/.exec(s.slice(i));
            const el = m && ATOMIC_MASS[m[0]] ? m[0] : m && ATOMIC_MASS[m[0][0]] ? m[0][0] : null;
            if (!el) return null;
            i += el.length; add(out, { [el]: 1 }, count());
        }
        return out;
    }
    const r = group();
    return r && i === s.length && Object.keys(r).length ? r : null;
}

export interface FormulaInfo { formula: string; mw: number | null; counts: Counts; unknown: string[]; charge: number }

const SUB = "₀₁₂₃₄₅₆₇₈₉", SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
const sub = (n: number) => n === 1 ? "" : String(n).split("").map(d => SUB[+d]).join("");

export function hill(counts: Counts): string {
    const els = Object.keys(counts).filter(e => counts[e] > 0);
    const order = counts.C ? ["C", "H", ...els.filter(e => e !== "C" && e !== "H").sort()] : els.sort();
    return order.filter(e => counts[e]).map(e => e + sub(counts[e])).join("");
}

// hFix: feste Zahl impliziter H je Atom-ID. Das Fragment-Werkzeug braucht das, weil ein Schnitt die
// Wasserstoffe nicht verändern darf – das Valenzmodell würde sonst welche erfinden (O⁺ als Oxonium).
export function formulaOf(atoms: Atom[], bonds: Bond[], hFix?: Map<number, number>): FormulaInfo {
    const counts: Counts = {}, unknown: string[] = [];
    let charge = 0;
    const add = (c: Counts) => { for (const e in c) counts[e] = (counts[e] ?? 0) + c[e]; };
    for (const a of atoms) {
        if (a.element === "TEXT" || a.element === "DUMMY" || isAttachStub(a.id, bonds)) continue;
        charge += a.charge ?? 0;
        // Ein eigenes Label beschreibt, was gezeichnet ist (auch die Wasserstoffe)
        const fromLabel = a.customLabel ? parseLabel(a.customLabel) : null;
        if (fromLabel) { add(fromLabel); continue; }
        // Nicht deutbares Label: nicht stillschweigend das Atom darunter zählen – Masse unbekannt
        if (a.customLabel && cleanLabel(a.customLabel) && cleanLabel(a.customLabel) !== a.element) { unknown.push(cleanLabel(a.customLabel)); continue; }
        if (ATOMIC_MASS[a.element]) {
            add({ [a.element]: 1 });
            const h = hFix?.get(a.id) ?? getImplicitHydrogens(a, bonds);
            if (h) add({ H: h });
        } else unknown.push(a.customLabel || a.element);
    }
    let mw: number | null = 0;
    for (const e in counts) mw += ATOMIC_MASS[e] * counts[e];
    if (unknown.length) mw = null;
    let formula = hill(counts) + (unknown.length ? " + " + [...new Set(unknown)].join(", ") : "");
    if (charge) formula += (Math.abs(charge) > 1 ? String(Math.abs(charge)).split("").map(d => SUP[d]).join("") : "") + (charge > 0 ? "⁺" : "⁻");
    return { formula, mw, counts, unknown, charge };
}
