// src/chemistry/iupac/graph.ts
// Molekülgraph für Nomenklatur und CIP: schwere Atome mit H-Zahl, Bindungsordnungen, Keilen und Lage.
// Beschriftungen (OMe, OTBS, CO2Me, Ph …) und eigene Reste werden in echte Atome aufgelöst, gezeichnete H-Atome
// zählen zum Nachbarn (ihre Lage und ihr Keil bleiben für R/S erhalten).
import { Atom, Bond } from "../../types";
import { getImplicitHydrogens } from "../../chemistry";
import { periodicTable } from "../../pse";
import { flipLabel } from "../label-flip";
import { radicalCount } from "../electrons";

export interface HPos { x: number; y: number; z: number }
export interface GAtom {
    el: string; h: number; charge: number; radical: number;
    x: number; y: number;
    src: number | null;        // Atom-ID in der Zeichnung (null: aus einer Beschriftung aufgelöst)
    nb: number[];              // Nachbarn (Indizes)
    hpos: HPos[];              // gezeichnete H-Atome (z: +1 Keil, −1 Strichkeil, 0 eben)
}
export interface GBond { a: number; b: number; order: number; from: number; z: number; src: Bond | null; dative: boolean }   // z: Keil vom Atom "from" aus

export class Mol {
    atoms: GAtom[] = [];
    bonds: GBond[] = [];
    private idx = new Map<string, number>();
    addAtom(a: Omit<GAtom, "nb" | "hpos"> & { hpos?: HPos[] }): number {
        this.atoms.push({ ...a, nb: [], hpos: a.hpos ?? [] });
        return this.atoms.length - 1;
    }
    addBond(a: number, b: number, order: number, src: Bond | null = null, from = -1, z = 0, dative = false) {
        this.bonds.push({ a, b, order, from, z, src, dative });
        this.idx.set(a < b ? `${a},${b}` : `${b},${a}`, this.bonds.length - 1);
        this.atoms[a].nb.push(b); this.atoms[b].nb.push(a);
    }
    bond(a: number, b: number): GBond | undefined {
        const i = this.idx.get(a < b ? `${a},${b}` : `${b},${a}`);
        return i === undefined ? undefined : this.bonds[i];
    }
    order(a: number, b: number): number { return this.bond(a, b)?.order ?? 0; }
    bondIndex(a: number, b: number): number { return this.idx.get(a < b ? `${a},${b}` : `${b},${a}`) ?? -1; }
}

const VALENCE: Record<string, number> = { C: 4, Si: 4, Sn: 4, N: 3, P: 3, As: 3, B: 3, O: 2, S: 2, F: 1, Cl: 1, Br: 1, I: 1, H: 1 };

// Metalle: Gruppen 1–12, Lanthanoide, Actinoide und die metallischen Hauptgruppen-Elemente.
// Ob eines davon Zentralatom eines Komplexes ist, entscheidet coord.ts.
export const METALS = new Set(("Li Na K Rb Cs Fr Be Mg Ca Sr Ba Ra Sc Ti V Cr Mn Fe Co Ni Cu Zn Y Zr Nb Mo Tc Ru Rh Pd Ag Cd " +
    "Hf Ta W Re Os Ir Pt Au Hg La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Ac Th Pa U Np Pu Am " +
    "Al Ga In Tl Ge Sn Pb Sb Bi").split(" "));

// Kürzel für Liganden direkt am Metall (erstes Atom bindet). hapto: Atome, die alle am Metall hängen (η).
const LIGAND: Record<string, { smi: string; hapto?: number[] }> = {
    CO: { smi: "C#O" }, OC: { smi: "C#O" }, CS: { smi: "C#S" }, NO: { smi: "N=O" }, ON: { smi: "N=O" },
    NC: { smi: "N#C" }, NCS: { smi: "N=C=S" }, SCN: { smi: "SC#N" }, NCO: { smi: "N=C=O" }, OCN: { smi: "OC#N" },
    N3: { smi: "N=N=N" }, ONO: { smi: "ON=O" }, ONO2: { smi: "ON(=O)=O" }, NO3: { smi: "ON(=O)=O" },
    py: { smi: "N1=CC=CC=C1" }, Py: { smi: "N1=CC=CC=C1" }, THF: { smi: "O1CCCC1" }, thf: { smi: "O1CCCC1" },
    MeCN: { smi: "N#CC" }, NCMe: { smi: "N#CC" }, PhCN: { smi: "N#CC1=CC=CC=C1" }, NCPh: { smi: "N#CC1=CC=CC=C1" },
    Cp: { smi: "C1=CC=CC1", hapto: [0, 1, 2, 3, 4] }, C5H5: { smi: "C1=CC=CC1", hapto: [0, 1, 2, 3, 4] },
    "Cp*": { smi: "C1(C)=C(C)C(C)=C(C)C1C", hapto: [0, 2, 4, 6, 8] }, C5Me5: { smi: "C1(C)=C(C)C(C)=C(C)C1C", hapto: [0, 2, 4, 6, 8] },
    COD: { smi: "C1=CCCC=CCC1", hapto: [0, 1, 4, 5] }, cod: { smi: "C1=CCCC=CCC1", hapto: [0, 1, 4, 5] },
    C6H6: { smi: "C1=CC=CC=C1", hapto: [0, 1, 2, 3, 4, 5] },
};
function ligandLabel(t: string): { frag: Frag; hapto?: number[] } | null {
    let smi = LIGAND[t]?.smi ?? null;
    const hapto = LIGAND[t]?.hapto;
    let m: RegExpMatchArray | null;
    if (!smi && (m = t.match(/^([PN]|As)\((.+)\)3$/) ?? t.match(/^([PN]|As)(.+)3$/))) {
        const r = R[m[2]] ?? (/^O(.+)$/.test(m[2]) && R[m[2].slice(1)] ? "O" + R[m[2].slice(1)] : null);
        if (r) smi = `${m[1] === "As" ? "[As]" : m[1]}(${r})(${r})${r}`;
    }
    const frag = smi ? parseFrag(smi) : null;
    return frag ? { frag, hapto } : null;
}

// --- Beschriftungen -> Fragment (Mini-SMILES, Kekulé, erstes Atom = Anknüpfung) ---
const R: Record<string, string> = {
    Me: "C", Et: "CC", Pr: "CCC", nPr: "CCC", "n-Pr": "CCC", iPr: "C(C)C", "i-Pr": "C(C)C",
    Bu: "CCCC", nBu: "CCCC", "n-Bu": "CCCC", iBu: "CC(C)C", "i-Bu": "CC(C)C", sBu: "C(C)CC", "s-Bu": "C(C)CC", tBu: "C(C)(C)C", "t-Bu": "C(C)(C)C",
    Ph: "C1=CC=CC=C1", Bn: "CC1=CC=CC=C1", Bz: "C(=O)C1=CC=CC=C1", Ac: "C(=O)C", Piv: "C(=O)C(C)(C)C",
    Boc: "C(=O)OC(C)(C)C", Cbz: "C(=O)OCC1=CC=CC=C1",
    Ts: "S(=O)(=O)C1=CC=C(C)C=C1", Tos: "S(=O)(=O)C1=CC=C(C)C=C1", Ms: "S(=O)(=O)C", Tf: "S(=O)(=O)C(F)(F)F",
    Cy: "C1CCCCC1", Vinyl: "C=C", vinyl: "C=C", Allyl: "CC=C", allyl: "CC=C",
    TMS: "[Si](C)(C)C", TES: "[Si](CC)(CC)CC", TBS: "[Si](C)(C)C(C)(C)C", TBDMS: "[Si](C)(C)C(C)(C)C",
    TIPS: "[Si](C(C)C)(C(C)C)C(C)C", TBDPS: "[Si](C1=CC=CC=C1)(C1=CC=CC=C1)C(C)(C)C",
    PMB: "CC1=CC=C(OC)C=C1", MOM: "COC", MEM: "COCCOC", THP: "C1OCCCC1", Mes: "C1=C(C)C=C(C)C=C1C", Tol: "C1=CC=C(C)C=C1",
    CF3: "C(F)(F)F", CCl3: "C(Cl)(Cl)Cl", CBr3: "C(Br)(Br)Br", C2F5: "C(F)(F)C(F)(F)F",
    CH3: "C", C2H5: "CC", CH2CH3: "CC", C3H7: "CCC", C6H5: "C1=CC=CC=C1", C6H11: "C1CCCCC1", CH2Ph: "CC1=CC=CC=C1",
};

export function labelSmiles(t: string): string | null {
    if (R[t]) return R[t];
    const fixed: Record<string, string> = {
        CN: "C#N", NO2: "N(=O)=O", CHO: "C=O", COOH: "C(=O)O", CO2H: "C(=O)O", CONH2: "C(=O)N", SO3H: "S(=O)(=O)O",
        SO2NH2: "S(=O)(=O)N", N3: "", OCN: "", SCN: "",
    };
    if (t in fixed) return fixed[t] || null;
    let m: RegExpMatchArray | null;
    const rs = (k: string): string | null => R[k] ?? (k.length < t.length ? labelSmiles(k) : null);
    if ((m = t.match(/^([OS])(.+)$/)) && rs(m[2])) return m[1] + "(" + rs(m[2]) + ")";
    if ((m = t.match(/^NH(.+)$/)) && rs(m[1])) return "N(" + rs(m[1]) + ")";
    if ((m = t.match(/^N(.+)2$/)) && rs(m[1])) return "N(" + rs(m[1]) + ")" + rs(m[1]);
    if ((m = t.match(/^N\((.+)\)(.+)$/)) && rs(m[1]) && rs(m[2])) return "N(" + rs(m[1]) + ")" + rs(m[2]);
    if ((m = t.match(/^(?:CO2|COO|C\(O\)O)(.+)$/)) && rs(m[1])) return "C(=O)O" + rs(m[1]);
    if ((m = t.match(/^(?:CO|C\(O\))(.+)$/)) && rs(m[1])) return "C(=O)" + rs(m[1]);
    if ((m = t.match(/^CONH(.+)$/)) && rs(m[1])) return "C(=O)N" + rs(m[1]);
    if ((m = t.match(/^CON(.+)2$/)) && rs(m[1])) return "C(=O)N(" + rs(m[1]) + ")" + rs(m[1]);
    if ((m = t.match(/^SO2(.+)$/)) && rs(m[1])) return "S(=O)(=O)" + rs(m[1]);
    if ((m = t.match(/^(Si|Sn)(.+)3$/)) && R[m[2]]) return `[${m[1]}](${R[m[2]]})(${R[m[2]]})${R[m[2]]}`;
    if ((m = t.match(/^(Si|Sn)\((.+)\)3$/)) && R[m[2]]) return `[${m[1]}](${R[m[2]]})(${R[m[2]]})${R[m[2]]}`;
    if ((m = t.match(/^CH2(.+)$/))) { const s = labelSmiles(m[1]) ?? (/^(OH|SH|NH2|F|Cl|Br|I)$/.test(m[1]) ? m[1].replace(/H\d?$/, "") : null); if (s) return "C" + "(" + s + ")"; }
    return null;
}

export interface Frag { els: string[]; bonds: [number, number, number][] }
export function parseFrag(s: string): Frag | null {
    const els: string[] = [], bonds: [number, number, number][] = [];
    const stack: number[] = [], ring = new Map<string, [number, number]>();
    let cur = -1, ord = 1, i = 0;
    while (i < s.length) {
        const c = s[i];
        if (c === "(") { stack.push(cur); i++; continue; }
        if (c === ")") { cur = stack.pop() ?? -1; i++; continue; }
        if (c === "=") { ord = 2; i++; continue; }
        if (c === "#") { ord = 3; i++; continue; }
        if (/\d/.test(c)) {
            const r = ring.get(c);
            if (r) { bonds.push([cur, r[0], Math.max(ord, r[1])]); ring.delete(c); } else ring.set(c, [cur, ord]);
            ord = 1; i++; continue;
        }
        let el: string;
        if (c === "[") { const e = s.indexOf("]", i); el = s.slice(i + 1, e); i = e + 1; }
        else if (s.startsWith("Cl", i) || s.startsWith("Br", i)) { el = s.slice(i, i + 2); i += 2; }
        else { el = c; i++; }
        if (!VALENCE[el]) return null;
        els.push(el);
        const k = els.length - 1;
        if (cur >= 0) bonds.push([cur, k, ord]);
        cur = k; ord = 1;
    }
    return ring.size ? null : { els, bonds };
}

// Eigene Reste (Residues-Ordner): Name -> Zeichnung, Anknüpfungsatom zuerst. Wird vom Renderer gesetzt.
let residueLookup: ((name: string) => { atoms: Atom[]; bonds: Bond[] } | null) | null = null;
export function setResidueLookup(fn: typeof residueLookup) { residueLookup = fn; }

function cleanLabel(s: string): string {
    return s.replace(/⁠/g, "").replace(/~/g, "")
        .replace(/_\((.*?)\)/g, "$1").replace(/\^\((.*?)\)/g, "")
        .replace(/[₀-₉]/g, c => String(c.charCodeAt(0) - 0x2080))
        .replace(/\s+/g, "");
}

export type GraphResult = { mol: Mol } | { error: string };

// atoms/bonds: ein zusammenhängendes Molekül aus der Zeichnung.
// radicals: Radikale zulassen (3D-Geometrie); für Namen sind sie ein Ausschlussgrund
export function buildMol(atoms: Atom[], bonds: Bond[], radicals = false): GraphResult {
    const chem = atoms.filter(a => a.element !== "TEXT" && a.element !== "DUMMY");
    const ids = new Set(chem.map(a => a.id));
    const bs = bonds.filter(b => b.type !== 4 && ids.has(b.id1) && ids.has(b.id2));
    if (bs.some(b => b.type === 7)) return { error: "attachment point" };
    const byId = new Map(chem.map(a => [a.id, a]));
    const deg = new Map<number, Bond[]>(chem.map(a => [a.id, []]));
    for (const b of bs) { deg.get(b.id1)!.push(b); deg.get(b.id2)!.push(b); }
    const ord = (b: Bond) => b.type === 2 ? 2 : b.type === 3 ? 3 : 1;

    const mol = new Mol();
    const at = new Map<number, number>();          // Zeichnungs-ID -> Index (bei Beschriftung: Anknüpfungsatom)
    const explicitH: Atom[] = [];
    const expand: { a: Atom; frag: Frag; hapto?: number[] }[] = [];
    const other = (b: Bond, id: number) => byId.get(b.id1 === id ? b.id2 : b.id1)!;
    const onMetal = (a: Atom) => deg.get(a.id)!.some(b => METALS.has(other(b, a.id).element));
    for (const a of chem) {
        if (a.radical && !radicals) return { error: "radical" };
        if (a.element === "H" && !a.customLabel) {
            const own = deg.get(a.id)!;
            if (own.length === 1 && ord(own[0]) === 1 && !a.charge) { explicitH.push(a); continue; }
            return { error: "hydrogen" };
        }
        let el = a.element, h = 0;
        if (a.customLabel) {
            const t = cleanLabel(a.customLabel);
            const cands = [t, cleanLabel(flipLabel(a.customLabel))];
            const em = cands.map(c => c.match(/^([A-Z][a-z]?)(?:H(\d*))?$/)).find(m => m && VALENCE[m[1]]);
            if (em) {
                el = em[1];
                // am Metall zählt die Beschriftung: "NH3" ist Ammin, nicht Amido
                if (onMetal(a)) {
                    const hl = em[2] === undefined ? 0 : em[2] ? parseInt(em[2]) : 1;
                    at.set(a.id, mol.addAtom({ el, h: hl, charge: a.charge ?? 0, radical: radicalCount(a), x: a.x, y: -a.y, src: a.id }));
                    continue;
                }
            } else {
                // mehrere Bindungen nur als Brücke zwischen Metallen ("OMe" an zwei Rh); das erste Fragmentatom bindet
                const own = deg.get(a.id)!;
                const bridge = own.length > 1 && own.every(b => METALS.has(other(b, a.id).element));
                if (own.length !== 1 && !bridge) return { error: `label "${t}"` };
                let frag: Frag | null = null;
                if (onMetal(a) && !bridge) for (const cand of cands) {
                    const l = ligandLabel(cand);
                    if (l) { expand.push({ a, frag: l.frag, hapto: l.hapto }); frag = l.frag; break; }
                }
                if (frag) continue;
                for (const cand of cands) {
                    const sm = labelSmiles(cand);
                    if (sm) { frag = parseFrag(sm); if (frag) break; }
                    const res = residueLookup?.(cand);
                    if (res) { frag = residueFrag(res); if (frag) break; }
                }
                if (!frag) return { error: `label "${t}"` };
                expand.push({ a, frag });
                continue;
            }
        }
        if (!VALENCE[el] && !(periodicTable[el] && el !== "TEXT")) return { error: `element ${el}` };
        // implizite H (die Bindung zu einem gezeichneten H zählt schon mit, das H selbst kommt unten dazu)
        h = getImplicitHydrogens({ ...a, element: el, customLabel: undefined }, bs);
        at.set(a.id, mol.addAtom({ el, h, charge: a.charge ?? 0, radical: radicalCount(a), x: a.x, y: -a.y, src: a.id }));
    }
    // Beschriftungen auflösen: Fragment-Atome; das erste ersetzt das beschriftete Atom
    for (const { a, frag } of expand) {
        const base = mol.atoms.length;
        frag.els.forEach((el, k) => mol.addAtom({ el, h: 0, charge: 0, radical: 0, x: a.x, y: -a.y, src: k === 0 ? a.id : null }));
        for (const [i, j, o] of frag.bonds) mol.addBond(base + i, base + j, o);
        at.set(a.id, base);
    }
    // gezeichnete H: beim Nachbarn zählen (getImplicitHydrogens hat die Bindung zum H schon abgezogen)
    for (const hA of explicitH) {
        const b = deg.get(hA.id)![0];
        const other = b.id1 === hA.id ? b.id2 : b.id1;
        const k = at.get(other);
        if (k === undefined) return { error: "hydrogen" };
        const z = (b.type === 5 || b.type === 6) && b.id1 === other ? (b.type === 5 ? 1 : -1) : 0;
        mol.atoms[k].hpos.push({ x: hA.x, y: -hA.y, z });
    }
    for (const b of bs) {
        if (explicitH.some(x => x.id === b.id1 || x.id === b.id2)) continue;
        const i = at.get(b.id1)!, j = at.get(b.id2)!;
        const z = b.type === 5 ? 1 : b.type === 6 ? -1 : 0;
        mol.addBond(i, j, ord(b), b, z ? i : -1, z, b.type === 8);
    }
    // η-Kürzel (Cp, COD …): alle π-Atome binden ans Metall
    for (const { a, hapto } of expand) {
        if (!hapto) continue;
        const base = at.get(a.id)!;
        const metal = mol.atoms[base].nb.find(n => METALS.has(mol.atoms[n].el));
        if (metal === undefined) continue;
        mol.bond(base, metal)!.dative = true;
        for (const k of hapto) if (k !== 0) mol.addBond(base + k, metal, 1, null, -1, 0, true);
    }
    // H-Zahl: gezeichnete Atome aus der Zeichnung (+ gezeichnete H), aufgelöste Fragmente über die Valenz
    for (let k = 0; k < mol.atoms.length; k++) {
        const g = mol.atoms[k];
        if (g.src !== null && byId.get(g.src) && !expand.some(e => e.a.id === g.src)) { g.h += g.hpos.length; continue; }
        const used = g.nb.reduce((s, n) => s + (mol.bond(k, n)!.dative ? 0 : mol.order(k, n)), 0);
        g.h = Math.max(0, (VALENCE[g.el] ?? 0) - used);
    }
    return { mol };
}

function residueFrag(r: { atoms: Atom[]; bonds: Bond[] }): Frag | null {
    const atoms = r.atoms.filter(a => a.element !== "TEXT" && a.element !== "DUMMY");
    if (atoms.some(a => a.customLabel || a.charge || !VALENCE[a.element])) return null;
    const ix = new Map(atoms.map((a, i) => [a.id, i]));
    const bonds: [number, number, number][] = [];
    for (const b of r.bonds) {
        const i = ix.get(b.id1), j = ix.get(b.id2);
        if (i === undefined || j === undefined || b.type === 4 || b.type === 7 || b.type === 8) continue;
        bonds.push([i, j, b.type === 2 ? 2 : b.type === 3 ? 3 : 1]);
    }
    return { els: atoms.map(a => a.element), bonds };
}
