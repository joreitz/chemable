// src/chemistry/iupac/coord.ts
// Additive Nomenklatur für einkernige Komplexe (IUPAC Red Book 2005, IR-9 und IR-10):
// Liganden alphabetisch vor dem Zentralatom, ohne Leerzeichen; anionische Liganden enden auf "o" (chlorido, acetato),
// anionische Komplexe auf "at" (ferrate, platinate). Werner-Komplexe bekommen die Oxidationszahl, Organometall-
// verbindungen (M–C, η) nur eine Ladungszahl (IR-10.2.1.4). κ nennt Donoratome, η die Haptizität.
// Organische Liganden benennt der substitutive Namer (namer.ts); Liganden, die er nicht sicher kann, führen zur Ablehnung.
//
// Bindungen ans Metall: Was am Ligandatom an Valenz fehlt (gezeichnete H und Bindungen im Liganden), gilt als
// Elektron vom Metall: M–Cl ist Chlorido, H3N–M (Beschriftung NH3 oder Koordinationsbindung) ist Ammin.
// Die Oxidationszahl ist dann Gesamtladung minus Summe der Ligandladungen.
import { Mol, METALS } from "./graph";
import { Namer, Unsupported, SubName } from "./namer";
import { perceiveStereo, StereoResult } from "./cip";
import { ringSystems } from "./rings";
import { mult, multK, wrap, alphaKey, locKey } from "./words";
import { periodicTable } from "../../pse";
import { Bond } from "../../types";

function fail(msg: string): never { throw new Unsupported(msg); }

const S_BLOCK = new Set(["Li", "Na", "K", "Rb", "Cs", "Be", "Mg", "Ca", "Sr", "Ba"]);
const P_BLOCK = new Set(["Al", "Ga", "In", "Tl", "Ge", "Sn", "Pb", "Sb", "Bi"]);
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const sup = (s: string) => s.replace(/\d/g, d => SUP[+d]);
const MINUS = "\u2212";
const HAL: Record<string, string> = { F: "fluorido", Cl: "chlorido", Br: "bromido", I: "iodido" };
const DONOR_EL = new Set(["N", "O", "S", "P", "As", "Se", "Te"]);

// höchste übliche Oxidationszahl: darüber liegt fast immer ein Zeichenfehler (fehlende Ladung, NH2 statt NH3)
const MAX_OX: Record<string, number> = {
    Li: 1, Na: 1, K: 1, Rb: 1, Cs: 1, Be: 2, Mg: 2, Ca: 2, Sr: 2, Ba: 2, Sc: 3, Y: 3, La: 3, Ti: 4, Zr: 4, Hf: 4,
    V: 5, Nb: 5, Ta: 5, Cr: 6, Mo: 6, W: 6, Mn: 7, Tc: 7, Re: 7, Fe: 6, Ru: 8, Os: 8, Co: 4, Rh: 4, Ir: 5,
    Ni: 4, Pd: 4, Pt: 4, Cu: 3, Ag: 3, Au: 3, Zn: 2, Cd: 2, Hg: 2, Al: 3, Ga: 3, In: 3, Tl: 3, Ge: 4, Sn: 4,
    Pb: 4, Sb: 5, Bi: 5, Th: 4, Pa: 5, U: 6, Np: 7, Pu: 7, Am: 6,
};
const maxOx = (el: string) => MAX_OX[el] ?? 4;      // Lanthanoide: III, Ce/Pr/Tb IV

function metalName(el: string): string {
    const n = periodicTable[el]?.name?.toLowerCase();
    if (!n) fail(`element ${el}`);
    return n;
}
const ATE: Record<string, string> = {
    Fe: "ferrate", Cu: "cuprate", Ag: "argentate", Au: "aurate", Pb: "plumbate", Sn: "stannate", Hg: "mercurate",
    Sb: "antimonate", W: "tungstate", Mn: "manganate", Mo: "molybdate", Zn: "zincate", Co: "cobaltate", Ni: "nickelate", Bi: "bismuthate",
};
function ateName(el: string): string {
    if (ATE[el]) return ATE[el];
    const n = metalName(el);
    if (n.endsWith("ium")) return n.slice(0, -3) + "ate";
    if (n.endsWith("um")) return n.slice(0, -2) + "ate";
    return n + "ate";
}
function roman(n: number): string {
    if (n === 0) return "0";
    const R: [number, string][] = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
    let k = Math.abs(n), out = "";
    for (const [v, s] of R) while (k >= v) { out += s; k -= v; }
    return (n < 0 ? MINUS : "") + out;
}
const chargeNum = (q: number) => `(${Math.abs(q)}${q > 0 ? "+" : MINUS})`;

// Grundvalenz (wie getImplicitHydrogens) und die kleinste erlaubte Valenz ≥ v (hypervalent gezeichnet: N(=O)=O)
const VAL: Record<string, number[]> = {
    H: [1], B: [3], C: [4], Si: [4], Ge: [4], Sn: [4], N: [3, 5], P: [3, 5], As: [3, 5], O: [2], S: [2, 4, 6], Se: [2, 4, 6],
    Te: [2, 4, 6], F: [1], Cl: [1, 3, 5, 7], Br: [1, 3, 5, 7], I: [1, 3, 5, 7],
};
function valence(el: string, charge: number, v: number): number {
    const base = VAL[el];
    if (!base) fail(`element ${el}`);
    const adj = (x: number) => ["C", "Si", "Ge", "Sn"].includes(el) ? x - Math.abs(charge) : el === "B" ? x + Math.abs(charge) * (charge < 0 ? 1 : -1) : x + charge;
    const opts = base.map(adj);
    return opts.find(x => x >= v) ?? opts[opts.length - 1];
}

export interface ComplexResult { name: string; stereo: { centers: { src: number; label: "R" | "S" }[]; bonds: { bond: Bond; label: "E" | "Z" }[] } }

interface LigName {
    text: string;          // Name ohne Zählpräfix (mit κ/η)
    sort: string;          // für die alphabetische Ordnung (ohne κ/η)
    simple: boolean;       // di/tri, keine Klammern (chlorido, aqua, acetato)
    organyl?: boolean;     // methyl, phenyl: Klammern, wenn nicht an erster Stelle
    kappa?: string;        // einfacher anorganischer Ligand mit einem Donoratom (nitrito-κN): Element
    q: number;             // Ladung als Ion (NaN: unbestimmt, η-Liganden)
    carbon: boolean;       // Metall–Kohlenstoff-Bindung (Organometall)
    nitrosyl?: boolean;
    donors: number[];      // Indizes im Gesamtgraphen
}

// ---------------- Hilfen ----------------
const ligKey = (l: LigName) => l.text + (l.kappa ? "-κ" + l.kappa : "");
function subMol(mol: Mol, atoms: number[], h = new Map<number, number>(), q = new Map<number, number>()): { m: Mol; ix: Map<number, number> } {
    const m = new Mol();
    const ix = new Map<number, number>();
    for (const a of atoms) {
        const g = mol.atoms[a];
        ix.set(a, m.addAtom({ el: g.el, h: h.get(a) ?? g.h, charge: q.get(a) ?? g.charge, radical: 0, x: g.x, y: g.y, src: g.src, hpos: g.hpos }));
    }
    for (const b of mol.bonds) {
        const i = ix.get(b.a), j = ix.get(b.b);
        if (i === undefined || j === undefined) continue;
        m.addBond(i, j, b.order, b.src, b.from >= 0 ? ix.get(b.from) ?? -1 : -1, b.z);
    }
    return { m, ix };
}
// Kopie mit Platzhaltern "*" (stehen für das Metall): ersetzte Atome und angehängte Platzhalter (Indizes bleiben gleich)
function withStars(base: Mol, replace: number[], add: { at: number; order: number }[]): Mol {
    const m = new Mol();
    base.atoms.forEach((g, i) => m.addAtom({ el: replace.includes(i) ? "*" : g.el, h: g.h, charge: replace.includes(i) ? 0 : g.charge, radical: 0, x: g.x, y: g.y, src: g.src, hpos: g.hpos }));
    for (const b of base.bonds) m.addBond(b.a, b.b, b.order, b.src, b.from, b.z);
    for (const { at, order } of add) {
        const k = m.addAtom({ el: "*", h: 0, charge: 0, radical: 0, x: base.atoms[at].x, y: base.atoms[at].y, src: null });
        m.addBond(at, k, order);
    }
    return m;
}
const anionEnding = (name: string) =>
    /ate$/.test(name) ? name.slice(0, -1) + "o" : /ide$/.test(name) ? name.slice(0, -1) + "o" : /ite$/.test(name) ? name.slice(0, -1) + "o" : null;

// κ-Angabe: Donoratome mit Lokanten (wo nötig) oder Strichen; equivalent: gleiche Schlüssel = gleichwertige Atome
function kappaTerm(base: Mol, donors: number[], locs: Map<number, string> | null): string {
    const key = (a: number): string => {
        const g = base.atoms[a];
        if (g.el === "O" && g.nb.length === 1) {
            const c = g.nb[0];
            const term = base.atoms[c].nb.filter(n => base.atoms[n].el === "O" && base.atoms[n].nb.length === 1);
            if (term.length >= 2) return `O@${c}`;
        }
        return `${a}`;
    };
    // mögliche Donoratome: N, O, S, P … mit freiem Elektronenpaar (nicht Sulfonyl-S, Nitro-N, Phosphoryl-P)
    const full: Record<string, number> = { N: 4, P: 5, As: 5, S: 6, Se: 6, Te: 6, O: 3 };
    const potential = new Set<string>();
    base.atoms.forEach((g, i) => {
        const v = g.h + g.nb.reduce((s, n) => s + base.order(i, n), 0);
        if (donors.includes(i) || (DONOR_EL.has(g.el) && g.charge <= 0 && v < full[g.el])) potential.add(key(i));
    });
    if (potential.size <= 1) return "";
    const byEl = new Map<string, number[]>();
    for (const d of donors) { const e = base.atoms[d].el; byEl.set(e, [...(byEl.get(e) ?? []), d]); }
    const groups: string[] = [];
    for (const e of [...byEl.keys()].sort()) {
        const ds = byEl.get(e)!;
        const keysE = new Set([...potential].filter(k => {
            const i = k.startsWith("O@") ? -1 : +k;
            return k.startsWith("O@") ? e === "O" : base.atoms[i].el === e;
        }));
        const needLoc = keysE.size > 1;
        const items = ds.map(d => {
            let l = "";
            if (needLoc) {
                const x = locs?.get(d);
                if (x === undefined || /^[A-Z]/.test(x)) fail("donor atom locant");
                l = x;
            }
            return { d, l };
        }).sort((p, q) => locKey(p.l || "0") - locKey(q.l || "0"));
        const seen = new Map<string, number>();
        const parts = items.map(({ l }) => {
            const n = seen.get(l) ?? 0;
            seen.set(l, n + 1);
            const lp = l.match(/^(\d+[a-z]?)('*)$/);
            const shown = lp ? sup(lp[1]) + lp[2] : l;
            return e + shown + "'".repeat(n);
        });
        groups.push("κ" + (ds.length > 1 ? sup(String(ds.length)) : "") + parts.join(","));
    }
    return groups.join(",");
}

// ---------------- Komplex ----------------
export function nameComplex(mol: Mol): ComplexResult | null {
    const N = mol.atoms.length;
    const metals = mol.atoms.map((a, i) => METALS.has(a.el) ? i : -1).filter(i => i >= 0);
    if (!metals.length) return null;
    // Hauptgruppen-Metalle mit M–C-Bindungen (Bu3Sn-, Me3Al): substitutiv, nicht hier
    const pOrgano = metals.filter(i => P_BLOCK.has(mol.atoms[i].el) && mol.atoms[i].nb.some(n => mol.atoms[n].el === "C")
        && !mol.atoms[i].nb.some(n => mol.bond(i, n)!.dative) && !mol.atoms[i].charge);
    if (pOrgano.length === metals.length) {
        if (metals.some(i => mol.atoms[i].el !== "Sn")) fail("organoelement compound");
        return null;
    }
    if (metals.length > 1) fail("polynuclear complex");
    const M = metals[0], mA = mol.atoms[M];
    const Q = mol.atoms.reduce((s, a) => s + a.charge, 0);
    const ligs: LigName[] = [];
    const stereo: ComplexResult["stereo"] = { centers: [], bonds: [] };

    // Hydrido (implizite und gezeichnete H am Metall)
    for (let k = 0; k < mA.h; k++) ligs.push({ text: "hydrido", sort: "hydrido", simple: true, q: -1, carbon: false, donors: [] });

    // Ligand-Komponenten
    const seen = new Set<number>([M]);
    for (let s = 0; s < N; s++) {
        if (seen.has(s)) continue;
        const comp: number[] = [];
        const st = [s];
        seen.add(s);
        while (st.length) {
            const v = st.pop()!;
            comp.push(v);
            for (const w of mol.atoms[v].nb) if (!seen.has(w)) { seen.add(w); st.push(w); }
        }
        comp.sort((a, b) => a - b);
        const donors = comp.filter(a => mol.atoms[a].nb.includes(M));
        if (!donors.length) fail("disconnected");
        ligs.push(nameLigand(mol, M, comp, donors, stereo));
    }

    // einzelnes Metallatom oder -ion
    if (!ligs.length) {
        if (Q < 0) fail("metal anion");
        return { name: metalName(mA.el) + (Q ? chargeNum(Q) : ""), stereo };
    }
    // Oxidationszahl / Ladungszahl
    const organo = ligs.some(l => l.carbon);
    const nitrosyl = ligs.some(l => l.nitrosyl);
    const sBlock = S_BLOCK.has(mA.el);        // Alkali-/Erdalkalimetalle: Oxidationszahl ist selbstverständlich
    let tail = "";
    if (organo || nitrosyl || sBlock) tail = Q ? chargeNum(Q) : "";
    else {
        const ox = Q - ligs.reduce((s, l) => s + l.q, 0);
        if (!Number.isFinite(ox) || ox < 0 || ox > maxOx(mA.el)) fail(`oxidation state ${ox} (check charges and hydrogens)`);
        tail = `(${roman(ox)})`;
    }
    const central = (Q < 0 ? ateName(mA.el) : metalName(mA.el)) + tail;

    // gleiche Liganden zusammenfassen, alphabetisch ordnen
    const groups = new Map<string, { l: LigName; n: number }>();
    for (const l of ligs) {
        const g = groups.get(ligKey(l));
        if (g) g.n++; else groups.set(ligKey(l), { l, n: 1 });
    }
    const list = [...groups.values()].sort((a, b) => {
        const x = alphaKey(a.l.sort), y = alphaKey(b.l.sort);
        return x < y ? -1 : x > y ? 1 : ligKey(a.l) < ligKey(b.l) ? -1 : 1;
    });
    // einfache Liganden mit κ wie im Red Book ohne Klammern ("nitrito-κN-cobalt"), sonst eingeklammert
    const enclosed = (l: LigName, n: number) => (n > 1 ? multK(n) : "") + wrap(l.kappa ? `${l.text}-κ${l.kappa}` : l.text);
    const words = list.map(({ l, n }, i) => {
        if (l.kappa) return l.simple ? (n > 1 ? mult(n) : "") + l.text + "-κ" + (n > 1 ? sup(String(n)) : "") + l.kappa + "-" : enclosed(l, n);
        if (l.simple && !(l.organyl && i > 0 && n === 1)) return (n > 1 ? mult(n) : "") + l.text;
        return enclosed(l, n);
    });
    for (let i = 0; i < words.length - 1; i++)
        if (words[i].endsWith("-") && /^[([{]/.test(words[i + 1])) words[i] = enclosed(list[i].l, list[i].n);
    const body = words.join("");

    // cis/trans an quadratisch-planaren Zentren (MA2B2, MA2BC; nur einzähnige Liganden)
    const prefix = squarePlanar(mol, M, ligs, mA.h);
    return { name: prefix + body + central, stereo };
}

function squarePlanar(mol: Mol, M: number, ligs: LigName[], hydrides: number): string {
    const el = mol.atoms[M].el;
    if (!["Pt", "Pd", "Au", "Rh", "Ir"].includes(el) || ligs.length !== 4 || hydrides) return "";
    if (ligs.some(l => l.donors.length !== 1)) return "";
    if (mol.atoms[M].nb.some(n => { const b = mol.bond(M, n)!; return b.z !== 0; })) return "";
    const byText = new Map<string, LigName[]>();
    for (const l of ligs) byText.set(ligKey(l), [...(byText.get(ligKey(l)) ?? []), l]);
    const counts = [...byText.values()].map(v => v.length).sort();
    if (!(counts.join() === "2,2" || counts.join() === "1,1,2")) return "";
    const pair = [...byText.values()].find(v => v.length === 2)!;
    const m = mol.atoms[M];
    const ang = (l: LigName) => { const d = mol.atoms[l.donors[0]]; return Math.atan2(d.y - m.y, d.x - m.x); };
    let diff = Math.abs(ang(pair[0]) - ang(pair[1])) * 180 / Math.PI;
    if (diff > 180) diff = 360 - diff;
    return diff < 125 ? "cis-" : diff > 145 ? "trans-" : "";
}

// ---------------- Liganden ----------------
function nameLigand(mol: Mol, M: number, comp: number[], donors: number[], stereo: ComplexResult["stereo"]): LigName {
    const A = (i: number) => mol.atoms[i];
    const els = comp.map(i => A(i).el);
    const bondToM = (d: number) => mol.bond(d, M)!;
    const inLig = (a: number) => A(a).nb.filter(n => n !== M).reduce((s, n) => s + mol.order(a, n), 0);
    const explicitQ = comp.reduce((s, i) => s + A(i).charge, 0);
    // fehlende Valenz am Donor = Elektronen vom Metall (anionischer Ligand)
    const open = (d: number) => { const v = A(d).h + inLig(d); return Math.max(0, valence(A(d).el, A(d).charge, v) - v); };
    const generalQ = () => explicitQ - donors.reduce((s, d) => s + open(d), 0);
    const one = donors.length === 1 ? donors[0] : -1;

    // --- einatomig ---
    if (comp.length === 1) {
        const a = A(comp[0]), el = a.el, h = a.h;
        if (bondToM(comp[0]).order > 1 && el !== "O" && el !== "N" && el !== "S") fail("ligand bond");
        const q = generalQ();
        const lig = (text: string, simple = true): LigName => ({ text, sort: text, simple, q, carbon: false, donors });
        if (el === "H") return lig("hydrido");
        if (HAL[el]) { if (h) fail("hydrogen halide ligand"); return lig(HAL[el]); }
        if (el === "O") return lig(["oxido", "hydroxido", "aqua"][h] ?? fail("oxygen ligand"));
        if (el === "N") return lig(["nitrido", "imido", "amido", "ammine"][h] ?? fail("nitrogen ligand"));
        if (el === "S") { if (h > 2) fail("sulfur ligand"); return lig(["sulfido", "sulfanido", "sulfane"][h], h < 2); }
        if (el === "Se" && h === 0) return lig("selenido");
        if (el === "P" && h === 3) return lig("phosphane", false);
        if (el === "As" && h === 3) return lig("arsane", false);
        if (el === "C") return organic();
        fail(`ligand ${el}`);
    }

    // --- kleine anorganische Liganden ---
    const formula = [...els].sort().join("");
    const center = comp.find(i => A(i).nb.filter(n => n !== M).length === comp.length - 1);
    const simpleK = (text: string, q: number, kappa?: string, extra: Partial<LigName> = {}): LigName =>
        ({ text, sort: text, simple: true, q, carbon: false, donors, kappa, ...extra });
    if (formula === "CO" || formula === "CS") {
        if (one < 0 || A(one).el !== "C") fail("ligand binding mode");
        return { text: formula === "CO" ? "carbonyl" : "thiocarbonyl", sort: formula === "CO" ? "carbonyl" : "thiocarbonyl", simple: true, q: 0, carbon: true, donors };
    }
    if (formula === "CN") {
        if (one < 0) fail("bridging cyanide");
        return A(one).el === "C" ? simpleK("cyanido", -1) : simpleK("cyanido", -1, "N");
    }
    if (formula === "NO") {
        if (one < 0 || A(one).el !== "N") fail("ligand binding mode");
        return simpleK("nitrosyl", 0, undefined, { nitrosyl: true });
    }
    if (formula === "NN") return { text: donors.length === 2 ? "η²-dinitrogen" : "dinitrogen", sort: "dinitrogen", simple: false, q: 0, carbon: false, donors };
    if (formula === "OO") {
        const q = generalQ();
        const t = q === 0 ? "dioxygen" : q === -1 ? "superoxido" : q === -2 ? "peroxido" : fail("dioxygen ligand");
        return { text: (donors.length === 2 ? "η²-" : "") + t, sort: t, simple: donors.length === 1 && q !== 0, q, carbon: false, donors };
    }
    if (formula === "NNN" && center !== undefined && A(center).el === "N" && one >= 0 && one !== center) return simpleK("azido", -1);
    if ((formula === "CNS" || formula === "CNO") && center !== undefined && A(center).el === "C" && one >= 0 && one !== center) {
        const t = formula === "CNS" ? "thiocyanato" : "cyanato";
        return simpleK(t, -1, A(one).el);
    }
    // Oxoanionen: Zentralatom + O
    if (center !== undefined && comp.every(i => i === center || (A(i).el === "O" && A(i).nb.filter(n => n !== M).length === 1))) {
        const E = A(center).el, nO = comp.length - 1;
        const T: Record<string, [string, number]> = { C3: ["carbonato", -2], N2: ["nitrito", -1], N3: ["nitrato", -1], S4: ["sulfato", -2],
            S3: ["sulfito", -2], P4: ["phosphato", -3], Cl4: ["perchlorato", -1], Cl3: ["chlorato", -1] };
        const t = T[E + nO];
        if (t) {
            const os = comp.filter(i => i !== center);
            const nH = os.reduce((s, o) => s + A(o).h, 0);
            if (os.some(o => A(o).h > 1) || donors.some(d => A(d).h)) fail("oxoanion ligand");
            const name = (nH ? (nH > 1 ? mult(nH) : "") + "hydrogen" : "") + t[0];
            const q = t[1] + nH;
            if (q >= 0) fail("oxoanion ligand");
            if (donors.includes(center)) {
                if (donors.length > 1) fail("ligand binding mode");
                return { ...simpleK(name, q, E), simple: nH < 2 };
            }
            const dk = donors.length === 1 ? "O" : donors.length === 2 ? "O,O'" : "O,O',O''";
            if (donors.length === 1) return { ...simpleK(name, q, "O"), simple: nH < 2 };
            return { text: `${name}-κ${sup(String(donors.length))}${dk}`, sort: name, simple: false, q, carbon: false, donors };
        }
    }
    if (!els.includes("C")) fail("inorganic ligand");
    return organic();

    // --- organische Liganden ---
    function organic(): LigName {
        // η: benachbarte Donoratome
        const dset = new Set(donors);
        const etaRun = donors.filter(d => A(d).nb.some(n => dset.has(n)));
        if (etaRun.length) {
            if (etaRun.length !== donors.length) fail("mixed η/κ ligand");
            return eta();
        }
        const hNew = new Map<number, number>(), qNew = new Map<number, number>();
        const cDon = donors.filter(d => A(d).el === "C");
        // σ-Organyl: C-Donor; ohne fehlende Valenz (als Koordinationsbindung gezeichnet) ein H weniger
        if (cDon.length) {
            if (donors.length > 1) fail(cDon.length > 1 ? "metallacycle" : "chelating organyl ligand");
            const d = cDon[0];
            const nbs = A(d).nb.filter(n => n !== M);
            // Isocyanid R–N≡C–M
            if (nbs.length === 1 && A(nbs[0]).el === "N" && mol.order(d, nbs[0]) === 3) {
                const n = nbs[0], r = A(n).nb.filter(x => x !== d);
                if (r.length !== 1) fail("isocyanide");
                const { m, ix } = subMol(mol, comp);
                const namer = new Namer(withStars(m, [ix.get(d)!], []), null);
                const rn = namer.sub(ix.get(r[0])!, ix.get(n)!);
                const text = `${rn.text} isocyanide`;
                return { text, sort: text, simple: false, q: 0, carbon: true, donors };
            }
            if (nbs.some(n => A(n).el === "N" || (A(n).el === "O" && mol.order(d, n) === 1))) fail("carbene ligand");
            let o = open(d);
            const bo = bondToM(d).order;
            if (o === 0) { hNew.set(d, Math.max(0, A(d).h - bo)); o = bo; if (A(d).h < bo) fail("carbon ligand"); }
            const { m, ix } = subMol(mol, comp, hNew, qNew);
            const st = ligandStereo(m, ix, donors, stereo);
            const ext = withStars(m, [], [{ at: ix.get(d)!, order: Math.min(o, 3) }]);
            const namer = new Namer(ext, st);
            const sub = namer.sub(ix.get(d)!, ext.atoms.length - 1);
            const simpleName = !sub.compound && !sub.locant && !/[\s([]/.test(sub.text);
            return { text: sub.text, sort: sub.text, simple: simpleName, organyl: simpleName, q: -o, carbon: true, donors };
        }
        // Heteroatom-Donoren
        let anionic = false;
        const amido: number[] = [], phos: number[] = [];
        for (const d of donors) {
            const g = A(d), o = open(d);
            if (g.el === "P" || g.el === "As") { phos.push(d); if (o) fail("phosphanido ligand"); continue; }
            if (o === 0) continue;
            if (g.el === "N") { amido.push(d); continue; }
            if ((g.el === "O" || g.el === "S") && o === 1) {
                if (g.charge) fail("charged donor");
                qNew.set(d, -1); anionic = true; continue;
            }
            fail(`${g.el} ligand`);
        }
        if (phos.length) {
            if (donors.length > 1) fail("polydentate phosphane");
            return phosphane(phos[0]);
        }
        if (amido.length) {
            if (donors.length > 1) fail("amido chelate");
            return amidoLig(amido[0]);
        }
        const { m, ix } = subMol(mol, comp, hNew, qNew);
        const st = ligandStereo(m, ix, donors, stereo);
        const namer = new Namer(m, st);
        let name = namer.nameMolecule();
        if (anionic) name = anionEnding(name) ?? fail("anionic ligand");
        const locs = namer.lastDraft?.locs?.() ?? null;
        const kt = kappaTerm(m, donors.map(d => ix.get(d)!), locs);
        const q = explicitQ - donors.reduce((s, d) => s + open(d), 0);
        // unsubstituierte Anionen ohne Klammern ("diacetato"), substituierte mit ("bis(trifluoromethanesulfonato)")
        const simpleName = anionic && !kt && /^(?:formato|acetato|oxalato|benzoato|phenolato|(?:meth|eth|prop|but|pent|hex)an(?:olato|oato|ethiolato))$/.test(name);
        return { text: kt ? `${name}-${kt}` : name, sort: name, simple: simpleName, q, carbon: false, donors };
    }

    function phosphane(p: number): LigName {
        const { m, ix } = subMol(mol, comp);
        if (ringSystems(m).systemOf.has(ix.get(p)!)) fail("ring phosphane");
        const star = ix.get(p)!;
        const namer = new Namer(withStars(m, [star], []), null);
        const nbs = m.atoms[star].nb;
        const word = A(p).el === "As" ? "arsane" : "phosphane";
        // Phosphit P(OR)3: "trimethyl phosphite"
        if (A(p).el === "P" && nbs.length === 3 && !m.atoms[star].h && nbs.every(n => m.atoms[n].el === "O" && m.atoms[n].nb.length === 2)) {
            const rs = nbs.map(o => namer.sub(m.atoms[o].nb.find(x => x !== star)!, o));
            if (new Set(rs.map(r => r.text)).size !== 1) fail("mixed phosphite");
            const r = rs[0];
            const text = `${mult(3)}${r.compound || r.locant ? wrap(r.text) : r.text} phosphite`;
            return { text, sort: text, simple: false, q: 0, carbon: false, donors };
        }
        const subs: SubName[] = nbs.map(n => namer.sub(n, star));
        const text = (subs.length ? namer.composeList(subs) : "") + word;
        return { text, sort: text, simple: false, q: 0, carbon: false, donors };
    }

    function amidoLig(n: number): LigName {
        const { m, ix } = subMol(mol, comp);
        const star = ix.get(n)!;
        if (ringSystems(m).systemOf.has(star)) fail("ring amido");
        const namer = new Namer(withStars(m, [star], []), null);
        const subs = m.atoms[star].nb.map(x => namer.sub(x, star));
        const o = open(n);
        const word = o === 1 ? "amido" : o === 2 ? "imido" : fail("amido ligand");
        const text = namer.composeList(subs) + word;
        return { text, sort: text, simple: false, q: explicitQ - o, carbon: false, donors };
    }

    function eta(): LigName {
        // H am Donor ohne die Metallbindungen (gezeichnet als Einfachbindung kostet sie sonst ein H)
        const hNew = new Map<number, number>();
        for (const d of donors) hNew.set(d, Math.max(0, valence(A(d).el, A(d).charge, inLig(d)) - inLig(d)));
        const { m, ix } = subMol(mol, comp, hNew);
        const st = ligandStereo(m, ix, donors, stereo);
        const D = donors.map(d => ix.get(d)!);
        const Dset = new Set(D);
        const rs = ringSystems(m);
        const n = D.length;
        const etaSym = "η" + sup(String(n)) + "-";
        // Cyclopentadienyl, Cycloheptatrienyl, Allyl (ungerade, ganze π-Systeme)
        const sys = rs.systemOf.get(D[0]);
        const wholeRing = !!sys && sys.atoms.length === n && D.every(d => sys.set.has(d)) && D.every(d => m.atoms[d].el === "C");
        if (wholeRing && (n === 5 || n === 7)) return yl(m, D, sys!.adj, n === 5 ? "cyclopentadienyl" : "cycloheptatrienyl", st, true);
        if (n === 3 && D.every(d => !rs.systemOf.has(d) && m.atoms[d].el === "C")) {
            const mid = D.find(d => D.filter(e => e !== d).every(e => m.atoms[d].nb.includes(e)));
            if (mid !== undefined) {
                const ends = D.filter(d => d !== mid);
                const adj = new Map<number, number[]>([[ends[0], [mid]], [mid, [ends[0], ends[1]]], [ends[1], [mid]]]);
                return yl(m, [ends[0], mid, ends[1]], adj, "allyl", st, false);
            }
        }
        // neutrale π-Liganden (Alkene, Diene, Arene): Name des Moleküls, η vor dem Stammnamen
        const namer = new Namer(m, st);
        namer.mark = "\u0001";
        const raw = namer.nameMolecule();
        const plain = raw.replace(/-\u0001(?=\d)/, "-").replace(/-?\u0001/, "");
        const parent = new Set(namer.lastDraft?.parent ?? []);
        const locs = namer.lastDraft?.locs?.() ?? new Map<number, string>();
        if (!D.every(d => parent.has(d))) fail("η in substituent");
        const unsat = [...parent].filter(a => m.atoms[a].nb.some(x => parent.has(x) && m.order(a, x) >= 2));
        const all = unsat.length === n && unsat.every(a => Dset.has(a));
        let text: string;
        if (all) text = raw.replace("\u0001", etaSym);
        else {
            const ls = D.map(d => locs.get(d)!).sort((a, b) => locKey(a) - locKey(b));
            text = `(${etaLocants(ls)}-η)-` + plain;
        }
        return { text, sort: plain, simple: false, q: NaN, carbon: true, donors };
    }

    // Ligand mit freier Valenz über das ganze π-System: Präfixe + η + Stammname
    function yl(m: Mol, ring: number[], adj: Map<number, number[]>, word: string, st: StereoResult, cyclic: boolean): LigName {
        // Reihenfolge entlang des Rings bzw. der Kette
        const order: number[] = [ring[0]];
        while (order.length < ring.length) {
            const last = order[order.length - 1];
            const nx = adj.get(last)!.find(x => !order.includes(x) && ring.includes(x));
            if (nx === undefined) fail("π system");
            order.push(nx);
        }
        const namer = new Namer(m, st);
        const subs: { at: number; sub: SubName }[] = [];
        for (const a of order) for (const x of m.atoms[a].nb) if (!ring.includes(x)) subs.push({ at: order.indexOf(a), sub: namer.sub(x, a) });
        const k = order.length;
        const numberings: number[][] = [];
        if (cyclic) for (let s = 0; s < k; s++) for (const dir of [1, -1]) numberings.push(order.map((_, i) => ((i - s) * dir % k + k) % k + 1));
        else numberings.push(order.map((_, i) => i + 1), order.map((_, i) => k - i));
        let best: { pre: { loc: string; sub: SubName }[]; key: number[]; alpha: number[] } | null = null;
        for (const num of numberings) {
            const pre = subs.map(s => ({ loc: String(num[s.at]), sub: s.sub }));
            const key = pre.map(p => +p.loc).sort((a, b) => a - b);
            const alpha = [...pre].sort((a, b) => alphaKey(a.sub.text) < alphaKey(b.sub.text) ? -1 : 1).map(p => +p.loc);
            const cmp = (x: number[], y: number[]) => { for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
            if (!best || cmp(key, best.key) < 0 || (cmp(key, best.key) === 0 && cmp(alpha, best.alpha) < 0)) best = { pre, key, alpha };
        }
        const groups = namer.groupPrefixes(best!.pre);
        const omit = subs.length === 1 || (groups.length === 1 && subs.length === k);
        const pre = namer.prefixString(groups, omit);
        const text = pre + (pre ? "-" : "") + "η" + sup(String(k)) + "-" + word;
        return { text, sort: pre + word, simple: false, q: NaN, carbon: true, donors };
    }
}

// Lokanten für η: Folgen ab drei als Bereich ("1–4"), sonst Komma
function etaLocants(ls: string[]): string {
    const nums = ls.map(l => /^\d+$/.test(l) ? +l : NaN);
    if (nums.some(isNaN)) return ls.join(",");
    const out: string[] = [];
    for (let i = 0; i < nums.length;) {
        let j = i;
        while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
        if (j - i >= 2) out.push(`${nums[i]}–${nums[j]}`); else for (let k = i; k <= j; k++) out.push(String(nums[k]));
        i = j + 1;
    }
    return out.join(",");
}

// R/S und E/Z im freien Liganden (Donoratome ausgenommen: ihnen fehlt das Metall als Nachbar)
function ligandStereo(m: Mol, ix: Map<number, number>, donors: number[], out: ComplexResult["stereo"]): StereoResult {
    const st = perceiveStereo(m);
    for (const d of donors) st.centers.delete(ix.get(d)!);
    st.centers.forEach((label, i) => { const s = m.atoms[i].src; if (s !== null) out.centers.push({ src: s, label }); });
    st.bonds.forEach((label, bi) => { const b = m.bonds[bi].src; if (b) out.bonds.push({ bond: b, label }); });
    return st;
}
