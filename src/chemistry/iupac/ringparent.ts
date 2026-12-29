// src/chemistry/iupac/ringparent.ts
// Ringsysteme als Stammhydride: Familie, Rang (Seniorität), erlaubte Nummerierungen und – je Nummerierung –
// die Beschreibung des Hydrierungszustands (indiziertes H, Hydro-Präfixe, "added hydrogen", -en/-in).
import { Mol } from "./graph";
import { RingSystem, ringOrder, hasPerfectMatching } from "./rings";
import { TEMPLATES, SATURATED_ONLY, Template } from "./templates";
import { alkStem, mult, hydride, locList, locKey, keys, cmpLocs } from "./words";

export type Num = Map<number, string>;

export interface RingDesc {
    indicated: string[]; added: string[]; hydro: string[]; ene: string[]; yne: string[];
    pre: string;                 // Hydro-Präfixe ("3,4-dihydro"), leer wenn keine
    core: string;                // "2H-pyran", "cyclohex-2-ene", "naphthalene", "1,1'-biphenyl" …
}

export interface RingParent {
    atoms: number[]; set: Set<number>;
    family: "benzene" | "carbocycle" | "hetmono" | "hetlarge" | "fused" | "saturated" | "vonbaeyer" | "spiro" | "assembly";
    name: string;                // Grundname (für Sonderfälle wie Benzol/Retained)
    key: number[];               // Seniorität: kleiner = höher
    numberings: Num[];
    monoSym: boolean;            // alle Positionen gleichwertig: Lokanten entfallen bei genau einer Modifikation
    bracket: boolean;            // Name in [ ] wenn eine Endung mit Lokant folgt (1,1'-Biphenyl)
    describe(num: Num, K: Set<number>): RingDesc | null;
    junction?: [number, number]; // Ringverknüpfung (Biphenyl)
}

const HET_ORDER = ["O", "S", "N"];
const PREFIX: Record<string, string> = { O: "oxa", S: "thia", N: "aza" };

function heteroKey(mol: Mol, atoms: number[], num: Num): number[][] {
    const all: number[] = [], per: number[][] = HET_ORDER.map(() => []);
    for (const a of atoms) {
        const el = mol.atoms[a].el;
        if (el === "C") continue;
        const k = locKey(num.get(a)!);
        all.push(k);
        per[HET_ORDER.indexOf(el)].push(k);
    }
    return [all.sort((p, q) => p - q), ...per.map(l => l.sort((p, q) => p - q))];
}
// nur die Nummerierungen behalten, die den Heteroatomen die niedrigsten Lokanten geben (erst alle, dann O, S, N)
function filterHetero(mol: Mol, atoms: number[], nums: Num[]): Num[] {
    let best: number[][] | null = null, out: Num[] = [];
    for (const n of nums) {
        const k = heteroKey(mol, atoms, n);
        let c = 0;
        if (best) for (let i = 0; i < k.length && !c; i++) c = cmpLocs(k[i], best[i]);
        if (!best || c < 0) { best = k; out = [n]; } else if (c === 0) out.push(n);
    }
    return out;
}

function monoNumberings(order: number[]): Num[] {
    const n = order.length, out: Num[] = [];
    for (let s = 0; s < n; s++) for (const d of [1, -1]) {
        const m: Num = new Map();
        for (let i = 0; i < n; i++) m.set(order[(s + d * i + n * 2) % n], String(i + 1));
        out.push(m);
    }
    return out;
}

// Mehrfachbindungen im Ring: Lokant = kleinerer Lokant (bei nicht aufeinanderfolgenden: "1(6)")
function bondLoc(num: Num, a: number, b: number): string {
    const la = num.get(a)!, lb = num.get(b)!;
    const [lo, hi] = locKey(la) <= locKey(lb) ? [la, lb] : [lb, la];
    const nlo = parseFloat(lo), nhi = parseFloat(hi);
    if (/^\d+$/.test(lo) && /^\d+$/.test(hi) && nhi - nlo === 1) return lo;
    return `${lo}(${hi})`;
}
function eneYne(mol: Mol, sys: RingSystem, num: Num): { ene: string[]; yne: string[] } {
    const ene: string[] = [], yne: string[] = [];
    for (const [a, b] of sys.bonds) {
        const o = mol.order(a, b);
        if (o === 2) ene.push(bondLoc(num, a, b)); else if (o === 3) yne.push(bondLoc(num, a, b));
    }
    return { ene, yne };
}

// ---------- Zerlegung: indiziertes H / Ketone ohne Zusatz / added hydrogen / Hydro-Präfixe ----------
interface Decomp { I: number[]; KI: number; A: number[]; Hy: number[] }

function decompositions(mol: Mol, sys: RingSystem, eff: number[], K: Set<number>, nI: number): Decomp[] | null {
    const effSet = new Set(eff);
    const adj = (v: number) => sys.adj.get(v)!.filter(w => effSet.has(w));
    const dbl = new Set<number>();
    for (const [a, b] of sys.bonds) if (mol.order(a, b) === 2) {
        if (dbl.has(a) || dbl.has(b)) return null;           // kumuliert
        dbl.add(a); dbl.add(b);
    }
    const U = eff.filter(v => !dbl.has(v));
    for (const k of K) if (dbl.has(k) || !effSet.has(k)) return null;
    const memo = new Map<string, boolean>();
    const pm = (removed: Set<number>) => {
        const rest = eff.filter(v => !removed.has(v));
        const key = rest.join(",");
        let r = memo.get(key);
        if (r === undefined) { r = hasPerfectMatching(rest, v => adj(v).filter(w => !removed.has(w))); memo.set(key, r); }
        return r;
    };
    const out: Decomp[] = [];
    const subsets = <T>(arr: T[], k: number): T[][] => {
        if (k === 0) return [[]];
        if (arr.length < k) return [];
        const [h, ...t] = arr;
        return [...subsets(t, k - 1).map(s => [h, ...s]), ...subsets(t, k)];
    };
    const allSubsets = <T>(arr: T[]): T[][] => arr.reduce<T[][]>((acc, x) => acc.concat(acc.map(s => [...s, x])), [[]]);
    if (U.length > 18) return null;
    for (const I of subsets(U, nI)) {
        const sI = new Set(I);
        if (!pm(sI)) continue;
        const KI = [...K].filter(k => sI.has(k)).length;
        const Krest = [...K].filter(k => !sI.has(k));
        for (const Kfree of allSubsets(Krest)) {
            if (Kfree.length % 2) continue;
            const s2 = new Set([...I, ...Kfree]);
            if (Kfree.length && !pm(s2)) continue;
            const KA = Krest.filter(k => !Kfree.includes(k));
            const pool = U.filter(v => !sI.has(v) && !K.has(v));
            for (const A of subsets(pool, KA.length)) {
                const s3 = new Set([...s2, ...KA, ...A]);
                if (!pm(s3)) continue;
                const Hy = U.filter(v => !s3.has(v));
                if (Hy.length % 2) continue;
                out.push({ I, KI, A, Hy });
            }
        }
    }
    return out;
}

function pickDecomp(ds: Decomp[], num: Num): Decomp {
    const L = (xs: number[]) => xs.map(x => locKey(num.get(x)!)).sort((p, q) => p - q);
    let best = ds[0];
    const cmp = (a: Decomp, b: Decomp) =>
        (a.A.length - b.A.length) || (b.KI - a.KI) || cmpLocs(L(a.I), L(b.I)) || cmpLocs(L(a.A), L(b.A)) || cmpLocs(L(a.Hy), L(b.Hy));
    for (const d of ds) if (cmp(d, best) < 0) best = d;
    return best;
}

const hydroText = (locs: string[], omit: boolean) => locs.length ? `${omit ? "" : locList(locs) + "-"}${mult(locs.length)}hydro` : "";
const indText = (locs: string[]) => locs.length ? W_ind(locs) : "";
function W_ind(locs: string[]) { return locList(locs).split(",").map(l => l + "H").join(",") + "-"; }

// ---------- Heteromonocyclen ----------
const RETAINED_UNSAT: Record<string, string> = {
    "5:N1": "pyrrole", "5:O1": "furan", "5:S1": "thiophene", "5:N1,N3": "imidazole", "5:N1,N2": "pyrazole",
    "6:N1": "pyridine", "6:N1,N3": "pyrimidine", "6:N1,N4": "pyrazine", "6:N1,N2": "pyridazine", "6:O1": "pyran", "6:S1": "thiopyran",
};
const RETAINED_SAT: Record<string, string> = {
    "5:N1": "pyrrolidine", "5:N1,N3": "imidazolidine", "5:N1,N2": "pyrazolidine",
    "6:N1": "piperidine", "6:N1,N4": "piperazine", "6:O1,N4": "morpholine", "6:S1,N4": "thiomorpholine",
};
function hwName(size: number, het: { el: string; loc: string }[], saturated: boolean): string | null {
    const counts = HET_ORDER.map(el => het.filter(h => h.el === el).length);
    let prefix = "";
    HET_ORDER.forEach((el, i) => {
        if (!counts[i]) return;
        let p = PREFIX[el];
        const m = counts[i] > 1 ? mult(counts[i]) : "";
        if (m.endsWith("a") && p.startsWith("a")) p = p.slice(1);
        p = m + p;
        if (prefix.endsWith("a") && /^[aeiou]/.test(p)) prefix = prefix.slice(0, -1);
        prefix += p;
    });
    const hasN = counts[2] > 0;
    const last = [...het].sort((a, b) => HET_ORDER.indexOf(b.el) - HET_ORDER.indexOf(a.el))[0].el;   // zuletzt zitiertes Heteroatom
    let stem: string;
    switch (size) {
        case 3: stem = saturated ? (hasN ? "iridine" : "irane") : (hasN ? "irine" : "irene"); break;
        case 4: stem = saturated ? (hasN ? "etidine" : "etane") : "ete"; break;
        case 5: stem = saturated ? (hasN ? "olidine" : "olane") : "ole"; break;
        case 6: stem = saturated ? (last === "N" ? "inane" : "ane") : "ine"; break;
        case 7: stem = saturated ? "epane" : "epine"; break;
        case 8: stem = saturated ? "ocane" : "ocine"; break;
        case 9: stem = saturated ? "onane" : "onine"; break;
        case 10: stem = saturated ? "ecane" : "ecine"; break;
        default: return null;
    }
    if (prefix.endsWith("a") && /^[aeiou]/.test(stem)) prefix = prefix.slice(0, -1);
    const name = prefix + stem;
    const total = het.length;
    if (total === 1 || (size === 5 && counts[2] === 4)) return name;
    return locList(het.map(h => h.loc)) + "-" + name;
}

// ---------- Vorlagen-Isomorphie ----------
function matchTemplate(mol: Mol, sys: RingSystem, t: Template): Num[] {
    if (t.atoms.length !== sys.atoms.length || t.bonds.length !== sys.bonds.length) return [];
    const tAdj = new Map<string, string[]>(t.atoms.map(a => [a.loc, []]));
    for (const [a, b] of t.bonds) { tAdj.get(a)!.push(b); tAdj.get(b)!.push(a); }
    const tEl = new Map(t.atoms.map(a => [a.loc, a.el]));
    // Reihenfolge: BFS über die Vorlage
    const order: string[] = [t.atoms[0].loc];
    for (let i = 0; i < order.length; i++) for (const w of tAdj.get(order[i])!) if (!order.includes(w)) order.push(w);
    const out: Num[] = [];
    const map = new Map<string, number>(), used = new Set<number>();
    const go = (i: number) => {
        if (out.length > 64) return;
        if (i === order.length) { out.push(new Map([...map].map(([l, a]) => [a, l]))); return; }
        const l = order[i];
        const tn = tAdj.get(l)!;
        const mappedNb = tn.filter(x => map.has(x)).map(x => map.get(x)!);
        const cands = mappedNb.length ? sys.adj.get(mappedNb[0])! : sys.atoms;
        for (const a of cands) {
            if (used.has(a) || mol.atoms[a].el !== tEl.get(l) || sys.adj.get(a)!.length !== tn.length) continue;
            if (!mappedNb.every(m => sys.adj.get(a)!.includes(m))) continue;
            map.set(l, a); used.add(a);
            go(i + 1);
            map.delete(l); used.delete(a);
        }
    };
    go(0);
    return out;
}

// ---------- Hauptfunktion ----------
export function buildRingParent(mol: Mol, sys: RingSystem): RingParent | { error: string } {
    const atoms = sys.atoms;
    for (const a of atoms) if (!["C", "N", "O", "S"].includes(mol.atoms[a].el)) return { error: `ring atom ${mol.atoms[a].el}` };
    const het = atoms.filter(a => mol.atoms[a].el !== "C");
    const nO = het.filter(a => mol.atoms[a].el === "O").length, nS = het.filter(a => mol.atoms[a].el === "S").length, nN = het.length - nO - nS;
    const dbl = sys.bonds.filter(([a, b]) => mol.order(a, b) === 2).length;
    const tri = sys.bonds.filter(([a, b]) => mol.order(a, b) === 3).length;
    const variety = [nO, nS, nN].filter(Boolean).length;
    const heteroClass = nN ? 0 : nO ? 1 : nS ? 2 : 3;
    const key = [heteroClass, -sys.cyclo, -atoms.length, -het.length, -variety, -nO, -nS, -nN, 1, -dbl - tri];
    // Atome, die in der "mancude"-Form eine Doppelbindung tragen können
    const eff = atoms.filter(a => {
        const el = mol.atoms[a].el, rd = sys.adj.get(a)!.length;
        return (el === "C" && rd <= 3) || (el === "N" && rd === 2);
    });
    const effSet = new Set(eff);
    const maxM = (() => {
        // größte Paarung über eff (kleine Systeme: Rückverfolgung über hasPerfectMatching nach Entfernen von k Atomen)
        for (let r = eff.length % 2; r <= eff.length; r += 2) {
            const subsets = (arr: number[], k: number): number[][] => k === 0 ? [[]] : arr.length < k ? [] : [...subsets(arr.slice(1), k - 1).map(s => [arr[0], ...s]), ...subsets(arr.slice(1), k)];
            for (const rm of subsets(eff, r)) {
                const rs = new Set(rm);
                const rest = eff.filter(v => !rs.has(v));
                if (hasPerfectMatching(rest, v => sys.adj.get(v)!.filter(w => effSet.has(w) && !rs.has(w)))) return (eff.length - r) / 2;
            }
        }
        return 0;
    })();
    const nI = eff.length - 2 * maxM;
    const mancudeDescribe = (base: string) => (num: Num, K: Set<number>): RingDesc | null => {
        if (tri) return null;
        const ds = decompositions(mol, sys, eff, K, nI);
        if (!ds || !ds.length) return null;
        const d = pickDecomp(ds, num);
        const L = (xs: number[]) => xs.map(x => num.get(x)!);
        const ind = L(d.I), add = L(d.A), hy = L(d.Hy);
        const full = d.A.length === 0 && sys.bonds.every(([a, b]) => mol.order(a, b) === 1);
        return { indicated: ind, added: add, hydro: hy, ene: [], yne: [], pre: hydroText(hy, full), core: indText(ind) + base };
    };

    // --- Monocyclen
    if (sys.cyclo === 1) {
        const order = ringOrder(sys);
        const n = order.length;
        const nums = monoNumberings(order);
        if (!het.length) {
            if (n === 6 && dbl === 3) {
                return { atoms, set: sys.set, family: "benzene", name: "benzene", key, numberings: nums, monoSym: true, bracket: false,
                    describe: () => ({ indicated: [], added: [], hydro: [], ene: [], yne: [], pre: "", core: "benzene" }) };
            }
            if (tri && n < 8) return { error: "small ring alkyne" };
            const stem = "cyclo" + alkStem(n);
            if (!alkStem(n)) return { error: "ring size" };
            return { atoms, set: sys.set, family: "carbocycle", name: stem, key, numberings: nums, monoSym: true, bracket: false,
                describe: (num) => {
                    const { ene, yne } = eneYne(mol, sys, num);
                    return { indicated: [], added: [], hydro: [], ene, yne, pre: "", core: hydride(stem, ene, yne) };
                } };
        }
        // Hantzsch-Widman: Nummer 1 trägt das ranghöchste Heteroatom (O > S > N), dann niedrigste Lokanten
        const topEl = HET_ORDER.find(el => het.some(a => mol.atoms[a].el === el))!;
        const hnums = filterHetero(mol, atoms, n > 10 ? nums : nums.filter(nm => het.some(a => mol.atoms[a].el === topEl && nm.get(a) === "1")));
        const hetOf = (num: Num) => het.map(a => ({ el: mol.atoms[a].el, loc: num.get(a)! })).sort((p, q) => locKey(p.loc) - locKey(q.loc));
        const sig = (num: Num) => `${n}:` + hetOf(num).map(h => h.el + h.loc).join(",");
        if (n > 10) {
            // Austauschnomenklatur: "1-oxacyclohexadecane"
            const stem = alkStem(n);
            if (!stem) return { error: "ring size" };
            return { atoms, set: sys.set, family: "hetlarge", name: "cyclo" + stem, key, numberings: hnums, monoSym: false, bracket: false,
                describe: (num) => {
                    const { ene, yne } = eneYne(mol, sys, num);
                    const parts = HET_ORDER.map(el => {
                        const ls = hetOf(num).filter(h => h.el === el).map(h => h.loc);
                        return ls.length ? `${locList(ls)}-${ls.length > 1 ? mult(ls.length) : ""}${PREFIX[el]}` : "";
                    }).filter(Boolean).join("-");
                    return { indicated: [], added: [], hydro: [], ene, yne, pre: "", core: parts + hydride("cyclo" + stem, ene, yne) };
                } };
        }
        if (tri) return { error: "ring alkyne" };
        const s0 = sig(hnums[0]);
        const satName = RETAINED_SAT[s0] ?? hwName(n, hetOf(hnums[0]), true);
        let unsName = RETAINED_UNSAT[s0] ?? hwName(n, hetOf(hnums[0]), false);
        if (!satName || !unsName) return { error: "ring" };
        const manc = mancudeDescribe(unsName);
        return { atoms, set: sys.set, family: "hetmono", name: unsName, key, numberings: hnums, monoSym: false, bracket: false,
            describe: (num, K) => {
                if (dbl === 0) return { indicated: [], added: [], hydro: [], ene: [], yne: [], pre: "", core: satName };
                return manc(num, K);
            } };
    }

    // --- Vorlagen (kondensierte Systeme, Adamantan)
    for (const t of TEMPLATES) {
        const nums = matchTemplate(mol, sys, t);
        if (!nums.length) continue;
        if (SATURATED_ONLY.has(t.name)) {
            if (dbl || tri) return { error: `unsaturated ${t.name}` };
            return { atoms, set: sys.set, family: "saturated", name: t.name, key, numberings: nums, monoSym: false, bracket: false,
                describe: () => ({ indicated: [], added: [], hydro: [], ene: [], yne: [], pre: "", core: t.name }) };
        }
        return { atoms, set: sys.set, family: "fused", name: t.name, key, numberings: nums, monoSym: false, bracket: false, describe: mancudeDescribe(t.name) };
    }

    if (sys.cyclo !== 2) return { error: "polycyclic system" };
    if (tri) return { error: "ring alkyne" };
    const deg = (a: number) => sys.adj.get(a)!.length;
    const spiroAt = atoms.filter(a => deg(a) === 4);
    const heads = atoms.filter(a => deg(a) === 3);
    const replacement = (num: Num) => HET_ORDER.map(el => {
        const ls = het.filter(a => mol.atoms[a].el === el).map(a => num.get(a)!);
        return ls.length ? `${locList(ls)}-${ls.length > 1 ? mult(ls.length) : ""}${PREFIX[el]}` : "";
    }).filter(Boolean).join("-");

    // --- Spiro (zwei Monocyclen an einem Atom)
    if (spiroAt.length === 1 && !heads.length) {
        const sp = spiroAt[0];
        const ringsFrom: number[][] = [];
        const seen = new Set<number>([sp]);
        for (const start of sys.adj.get(sp)!) {
            if (seen.has(start)) continue;
            const path = [start]; seen.add(start);
            let prev = sp, cur = start;
            while (true) {
                const nx = sys.adj.get(cur)!.find(w => w !== prev && !seen.has(w));
                if (nx === undefined) break;
                path.push(nx); seen.add(nx); prev = cur; cur = nx;
            }
            ringsFrom.push(path);
        }
        if (ringsFrom.length !== 2) return { error: "spiro" };
        ringsFrom.sort((p, q) => p.length - q.length);
        const [a, b] = ringsFrom;
        const total = a.length + b.length + 1;
        const nums: Num[] = [];
        const orders = a.length === b.length ? [[a, b], [b, a]] : [[a, b]];
        for (const [r1, r2] of orders) for (const d1 of [r1, [...r1].reverse()]) for (const d2 of [r2, [...r2].reverse()]) {
            const m: Num = new Map();
            d1.forEach((x, i) => m.set(x, String(i + 1)));
            m.set(sp, String(d1.length + 1));
            d2.forEach((x, i) => m.set(x, String(d1.length + 2 + i)));
            nums.push(m);
        }
        const base = `spiro[${a.length}.${b.length}]` + alkStem(total);
        return { atoms, set: sys.set, family: "spiro", name: base, key, numberings: het.length ? filterHetero(mol, atoms, nums) : nums, monoSym: false, bracket: false,
            describe: (num) => {
                const { ene, yne } = eneYne(mol, sys, num);
                return { indicated: [], added: [], hydro: [], ene, yne, pre: "", core: replacement(num) + hydride(`spiro[${a.length}.${b.length}]` + alkStem(total), ene, yne) };
            } };
    }

    // --- von Baeyer (Bicyclen)
    if (heads.length !== 2 || spiroAt.length) return { error: "ring system" };
    const [h1, h2] = heads;
    const bridges: number[][] = [];
    for (const start of sys.adj.get(h1)!) {
        if (start === h2) { bridges.push([]); continue; }
        const path = [start];
        let prev = h1, cur = start;
        while (cur !== h2) {
            const nx = sys.adj.get(cur)!.find(w => w !== prev)!;
            if (nx === h2) break;
            path.push(nx); prev = cur; cur = nx;
        }
        bridges.push(path);
    }
    if (bridges.length !== 3) return { error: "ring system" };
    const sizes = bridges.map(b => b.length).sort((p, q) => q - p);
    if (sizes[2] === 0 && sizes[0] >= 3 && sizes[1] >= 3) return { error: "fused ring system" };
    const total = atoms.length;
    const nums: Num[] = [];
    const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const [s, e] of [[h1, h2], [h2, h1]]) for (const p of perms) {
        const [b1, b2, b3] = p.map(i => bridges[i]);
        if (b1.length < b2.length || b2.length < b3.length) continue;
        // Brücken vom Startatom aus orientieren
        const fromS = (b: number[]) => (b.length && sys.adj.get(s)!.includes(b[0])) ? b : [...b].reverse();
        const m: Num = new Map();
        let k = 1;
        m.set(s, String(k++));
        for (const x of fromS(b1)) m.set(x, String(k++));
        m.set(e, String(k++));
        for (const x of [...fromS(b2)].reverse()) m.set(x, String(k++));
        for (const x of fromS(b3)) m.set(x, String(k++));
        nums.push(m);
    }
    const base = `bicyclo[${sizes.join(".")}]` + alkStem(total);
    return { atoms, set: sys.set, family: "vonbaeyer", name: base, key, numberings: het.length ? filterHetero(mol, atoms, nums) : nums, monoSym: false, bracket: false,
        describe: (num) => {
            const { ene, yne } = eneYne(mol, sys, num);
            return { indicated: [], added: [], hydro: [], ene, yne, pre: "", core: replacement(num) + hydride(base, ene, yne) };
        } };
}

// Ringverbund aus zwei gleichen, einfachen Ringsystemen (1,1'-Biphenyl, 2,2'-Bipyridin, 1,1'-Bi(cyclohexan))
export function simpleRingCore(mol: Mol, r: RingParent): string | null {
    for (const a of r.atoms) for (const n of mol.atoms[a].nb) if (!r.set.has(n) && mol.order(a, n) > 1) return null;
    const d = r.describe(r.numberings[0], new Set());
    if (!d || d.indicated.length || d.hydro.length || d.added.length || d.ene.length || d.yne.length || d.pre) return null;
    return d.core;
}
export function buildAssembly(mol: Mol, rA: RingParent, rB: RingParent, a: number, b: number): RingParent | null {
    const core = simpleRingCore(mol, rA);
    if (!core || core !== simpleRingCore(mol, rB) || rA.atoms.length !== rB.atoms.length) return null;
    let nums: Num[] = [];
    let bestKey: number[] | null = null;
    for (const [x, rx, y, ry] of [[a, rA, b, rB], [b, rB, a, rA]] as [number, RingParent, number, RingParent][])
        for (const n1 of rx.numberings) for (const n2 of ry.numberings) {
            const k = [locKey(n1.get(x)!), locKey(n2.get(y)! + "'")];
            const c = bestKey ? cmpLocs(k, bestKey) : -1;
            if (c > 0) continue;
            const m: Num = new Map(n1);
            n2.forEach((l, v) => m.set(v, l + "'"));
            if (c < 0) { nums = []; bestKey = k; }
            nums.push(m);
        }
    const key = [...rA.key];
    key[8] = 0;
    const base = rA.family === "benzene" ? "phenyl" : /^cyclo|\d/.test(core) ? `(${core})` : core;
    return { atoms: [...rA.atoms, ...rB.atoms], set: new Set([...rA.atoms, ...rB.atoms]), family: "assembly", name: "bi" + base, key,
        numberings: nums, monoSym: false, bracket: true, junction: [a, b],
        describe: (num) => {
            const ls = [num.get(a)!, num.get(b)!].sort((p, q) => locKey(p) - locKey(q));
            return { indicated: [], added: [], hydro: [], ene: [], yne: [], pre: "", core: `${ls.join(",")}-bi${base}` };
        } };
}

export { keys };
