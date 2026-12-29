// src/chemistry/iupac/namer.ts
// Substitutive Nomenklatur nach IUPAC 2013 auf dem Molekülgraphen:
// 1. charakteristische Gruppen erkennen, höchstrangige Gruppe = Suffix
// 2. Stammhydrid wählen (max. Suffixgruppen, Ringe vor Ketten, Ring-/Kettenseniorität)
// 3. Nummerierung nach den Kriterien (indiziertes H, Suffixe, Hydro/en/in, Präfixe, Alphabet)
// 4. Substituenten rekursiv benennen (freie Valenz als Suffix "-yl"), Präfixe alphabetisch zusammensetzen.
// Was nicht sicher abgedeckt ist, wird abgelehnt (Unsupported) statt falsch benannt.
import { Mol } from "./graph";
import { ringSystems, RingSystem } from "./rings";
import { buildRingParent, buildAssembly, RingParent, RingDesc, Num } from "./ringparent";
import { StereoResult } from "./cip";
import { alkStem, mult, multK, multEnding, hydride, locList, locKey, cmpLocs, keys, attach, wrap, alphaKey } from "./words";

export class Unsupported extends Error {}
function fail(msg: string): never { throw new Unsupported(msg); }

// Rangfolge der Hauptgruppen (P-41): Anionen > Säuren > Ester > Säurehalogenide > Amide > Nitrile > Aldehyde > Ketone > Alkohole > Amine > Imine;
// innerhalb einer Klasse Carbonsäure-Derivate vor Kohlensäure- (Carbamat) und Sulfonsäure-Derivaten.
// Anionen (-COO⁻, -SO3⁻, -O⁻, -S⁻) braucht vor allem die Komplex-Nomenklatur (acetato, methanolato …).
type GType = "carboxylate" | "sulfonate" | "olate" | "thiolate"
    | "acid" | "sacid" | "ester" | "carbamate" | "sester" | "acylhalide" | "shalide" | "amide" | "samide"
    | "nitrile" | "aldehyde" | "ketone" | "alcohol" | "thiol" | "amine" | "imine";
const SENIOR: GType[] = ["carboxylate", "sulfonate", "olate", "thiolate",
    "acid", "sacid", "ester", "carbamate", "sester", "acylhalide", "shalide", "amide", "samide",
    "nitrile", "aldehyde", "ketone", "alcohol", "thiol", "amine", "imine"];
const CTYPE = new Set<GType>(["carboxylate", "acid", "ester", "acylhalide", "amide", "nitrile", "aldehyde"]);
const STYPE = new Set<GType>(["sulfonate", "sacid", "sester", "shalide", "samide"]);      // am Sulfonyl-S, Suffix immer angehängt
const HAL: Record<string, string> = { F: "fluoro", Cl: "chloro", Br: "bromo", I: "iodo" };
const HALIDE: Record<string, string> = { F: "fluoride", Cl: "chloride", Br: "bromide", I: "iodide" };

// carbon: Funktions-C (bzw. S bei Sulfonyl-Gruppen), het: Heteroatom der Gruppe, alkyl: O-Rest bei Estern, n: N des Carbamats
interface Group { type: GType; carbon: number; het: number; oxo: number; alkyl: number; n?: number }

export interface SubName {
    text: string;
    compound: boolean;      // enthält eigene Substituenten -> bis(...), Klammern
    locant: boolean;        // enthält Lokanten -> Klammern
    oxy?: string;           // Alkoxy-Kurzform ("methoxy", "2-chloroethoxy", "tert-butoxy", "phenoxy")
    amido?: string;         // Acyl -> "-amido"
    acyl?: boolean;
    kappaAtoms?: number[];  // Donoratome, deren κ im Text dieses Substituenten steht (Komplex-Liganden)
}
// κ hinter einem Namensteil: Donoratome unter "atoms" (Stammatome eines Substituenten oder eine einfache Gruppe)
export type KappaHook = (atoms: number[], locs: Map<number, string> | null) => { text: string; atoms: number[] };
const simple = (text: string): SubName => ({ text, compound: false, locant: false });

type FvKind = "yl" | "oyl" | "carbonyl" | "sulfonyl";
interface Fv { att: number; from: number; order: number; kind: FvKind; site: number }
// mehrere freie Valenzen (Einfachbindungen) an einem Stammhydrid: "ethane-1,2-diyl", "1,2-phenylene"
interface MultiFv { att: number; from: number }
interface Ctx { main: boolean; principal: GType | null; pgroups: Group[]; fv?: Fv; multi?: MultiFv[] }
interface Cand { kind: "chain" | "ring"; atoms: number[]; set: Set<number>; ring?: RingParent; mode?: "terminal" | "carbo" }
type KeyPart = number | number[];
interface Draft { key: KeyPart[]; name: () => string; text?: SubName; locs?: () => Map<number, string>; parent?: number[]; subs?: SubName[] }

function cmpKey(a: Draft, b: Draft): number {
    for (let i = 0; i < Math.max(a.key.length, b.key.length); i++) {
        const x = a.key[i], y = b.key[i];
        if (x === undefined || y === undefined) return x === undefined ? (y === undefined ? 0 : -1) : 1;
        const c = Array.isArray(x) ? cmpLocs(x, y as number[]) : (x as number) - (y as number);
        if (c) return c;
    }
    const na = alphaKey(a.name()), nb = alphaKey(b.name());
    return na < nb ? -1 : na > nb ? 1 : 0;
}

export class Namer {
    private rs: ReturnType<typeof ringSystems>;
    private ringCache = new Map<RingSystem, RingParent>();
    private groups: Group[] = [];
    private nitrileC = new Set<number>();
    private acidC = new Set<number>();
    private anionC = new Set<number>();           // Carboxylat-C
    private special = new Set<number>();          // Kohlensäure-Derivate (Carbamat, Harnstoff, Carbonat)
    private sulfonyl = new Set<number>();
    private nitro = new Set<number>();
    private imineN = new Set<number>();
    private subCache = new Map<string, SubName | Unsupported>();
    private biphenyl: { a: number; b: number }[] = [];
    principal: GType | null = null;
    mark = "";                                     // vor dem Stammnamen einfügen (η bei Liganden)
    lastDraft: Draft | null = null;
    // Komplex-Liganden: κ für Donoratome in Substituenten direkt hinter dem Substituentennamen (Red Book IR-9.2.4.2)
    kappaHook: KappaHook | null = null;
    private depth = 0;                             // > 0: innerhalb eines Substituenten
    private kFrames: Set<number>[] = [];

    // allowP: Phosphan-P als Präfix "phosphanyl" (nur Komplex-Liganden; als eigenständiges Molekül wäre Phosphan der Stamm)
    constructor(private mol: Mol, private stereo: StereoResult | null, private allowP = false) {
        this.rs = ringSystems(mol);
        this.perceive();
    }

    private el(i: number) { return this.mol.atoms[i].el; }
    private inRing(i: number) { return this.rs.systemOf.has(i); }
    private ringBond(a: number, b: number) { return this.rs.ringBond(a, b); }
    private oxoOf(c: number): number {
        return this.mol.atoms[c].nb.find(n => this.el(n) === "O" && this.mol.order(c, n) === 2 && this.mol.atoms[n].nb.length === 1) ?? -1;
    }
    private ringParent(sys: RingSystem): RingParent {
        let r = this.ringCache.get(sys);
        if (!r) {
            const b = buildRingParent(this.mol, sys);
            if ("error" in b) fail(b.error);
            r = b;
            this.ringCache.set(sys, r);
        }
        return r;
    }

    // ---------------- Erkennung ----------------
    private perceive() {
        const m = this.mol;
        const N = m.atoms.length;
        if (!m.atoms.some(a => a.el === "C")) fail("no carbon");
        for (let i = 0; i < N; i++) {
            const a = m.atoms[i];
            if (!["C", "N", "O", "S", "F", "Cl", "Br", "I", "Si", "Sn", "*"].includes(a.el)
                && !(a.el === "P" && this.allowP && !this.inRing(i) && !a.charge && a.nb.every(n => m.order(i, n) === 1))) fail(`element ${a.el}`);
            if ((a.el === "Si" || a.el === "Sn") && this.inRing(i)) fail(`ring ${a.el}`);
        }
        // Nitro (auch fünfbindig gezeichnet)
        for (let i = 0; i < N; i++) {
            const a = m.atoms[i];
            if (a.el !== "N" || this.inRing(i)) continue;
            const os = a.nb.filter(n => this.el(n) === "O" && m.atoms[n].nb.length === 1);
            if (os.length !== 2 || a.nb.length !== 3) continue;
            const c = a.nb.find(n => !os.includes(n))!;
            if (this.el(c) !== "C") continue;
            const ords = os.map(o => m.order(i, o)).sort();
            const ok = (a.charge === 1 && ords[0] === 1 && ords[1] === 2 && os.some(o => m.atoms[o].charge === -1)) || (a.charge === 0 && ords[0] === 2 && ords[1] === 2);
            if (ok) { this.nitro.add(i); os.forEach(o => this.nitro.add(o)); }
        }
        // Ladungen: nur Nitro und anionisches O/S an C bzw. Sulfonyl-S (Carboxylat, Sulfonat, Olat, Thiolat)
        const anionic = (i: number) => {
            const a = m.atoms[i];
            return a.charge === -1 && (a.el === "O" || a.el === "S") && a.nb.length === 1 && a.h === 0
                && m.order(i, a.nb[0]) === 1 && ["C", "S"].includes(this.el(a.nb[0]));
        };
        for (let i = 0; i < N; i++) if (m.atoms[i].charge && !this.nitro.has(i) && !anionic(i)) fail("charge");
        // Platzhalter "*" steht für das Metall: Heteroatome daran werden nicht als Gruppe geprüft
        const star = (n: number) => this.el(n) === "*";
        // O-Rest an N oder Imin-N: OH oder O-Alkyl (kein Acyl)
        const plainO = (o: number, from: number) => {
            const r = m.atoms[o].nb.filter(n => n !== from);
            if (r.length > 1) return false;
            if (!r.length) return m.atoms[o].h === 1;
            return this.el(r[0]) === "C" && this.oxoOf(r[0]) < 0;
        };

        // Carbonyl-, Nitril-, Imin-Kohlenstoffe
        for (let c = 0; c < N; c++) {
            if (this.el(c) !== "C") continue;
            const nbs = m.atoms[c].nb.filter(n => !star(n));
            if (nbs.some(n => this.el(n) === "S" && m.order(c, n) === 2)) fail("thiocarbonyl");
            const triN = nbs.find(n => this.el(n) === "N" && m.order(c, n) === 3);
            if (triN !== undefined) {
                if (this.inRing(c) || m.atoms[triN].nb.length !== 1) fail("nitrile");
                this.nitrileC.add(c);
                this.groups.push({ type: "nitrile", carbon: c, het: triN, oxo: -1, alkyl: -1 });
                continue;
            }
            // Imin C=N-R (R = H, C, OH/OR: Oxim, NR2: Hydrazon); Amidine usw. nicht
            const dN = nbs.find(n => this.el(n) === "N" && m.order(c, n) === 2 && !this.ringBond(c, n));
            if (dN !== undefined) {
                if (this.inRing(dN) || nbs.some(n => n !== dN && this.el(n) !== "C")) fail("amidine or iminium");
                const xs = m.atoms[dN].nb.filter(n => n !== c);
                if (xs.length > 1 || xs.some(x => m.order(dN, x) !== 1)) fail("imine");
                const x = xs[0];
                if (x !== undefined) {
                    const ex = this.el(x);
                    if (ex === "C") { if (this.oxoOf(x) >= 0) fail("N-acyl imine"); }
                    else if (ex === "O") { if (!plainO(x, dN)) fail("oxime ester"); }
                    else if (ex === "N") {
                        if (!this.inRing(x) && m.atoms[x].nb.some(n => n !== dN && (this.el(n) !== "C" || this.oxoOf(n) >= 0 || m.order(x, n) !== 1))) fail("hydrazone");
                    } else fail("imine");
                }
                this.imineN.add(dN);
                this.groups.push({ type: "imine", carbon: c, het: dN, oxo: -1, alkyl: -1 });
                continue;
            }
            if (nbs.some(n => this.el(n) === "C" && m.order(c, n) === 3) && this.inRing(c) && m.atoms[c].nb.length < 2) fail("alkyne");
            const oxo = this.oxoOf(c);
            if (oxo < 0) continue;
            if (this.inRing(c)) { this.groups.push({ type: "ketone", carbon: c, het: -1, oxo, alkyl: -1 }); continue; }
            const others = nbs.filter(n => n !== oxo);
            const hetAc = others.filter(n => this.el(n) !== "C" && !this.inRing(n));
            const skel = others.filter(n => this.el(n) === "C" || this.inRing(n));
            if (!hetAc.length) {
                this.groups.push({ type: skel.length === 2 ? "ketone" : "aldehyde", carbon: c, het: -1, oxo, alkyl: -1 });
            } else if (hetAc.length === 1) {
                const x = hetAc[0], ex = this.el(x);
                if (m.order(c, x) !== 1) fail("C(=O)=X");
                if (ex === "O") {
                    const xo = m.atoms[x].nb.filter(n => n !== c);
                    if (!xo.length && m.atoms[x].charge === -1) { this.anionC.add(c); this.groups.push({ type: "carboxylate", carbon: c, het: x, oxo, alkyl: -1 }); }
                    else if (!xo.length) { this.acidC.add(c); this.groups.push({ type: "acid", carbon: c, het: x, oxo, alkyl: -1 }); }
                    else {
                        const r = xo[0];
                        if (this.el(r) !== "C" || this.oxoOf(r) >= 0) fail("anhydride or unusual ester");
                        this.groups.push({ type: "ester", carbon: c, het: x, oxo, alkyl: r });
                    }
                } else if (ex === "N") {
                    // Amid-N: C-Substituenten, höchstens ein O (Weinreb-Amid, Hydroxamsäure)
                    const no = m.atoms[x].nb.filter(n => n !== c);
                    let nO = 0;
                    for (const n of no) {
                        if (this.el(n) === "O") { nO++; if (!plainO(n, x)) fail("N-acyloxy amide"); continue; }
                        if (this.el(n) !== "C") fail("N-heteroatom amide");
                        if (this.oxoOf(n) >= 0) fail("imide");
                    }
                    if (nO > 1) fail("N-heteroatom amide");
                    this.groups.push({ type: "amide", carbon: c, het: x, oxo, alkyl: -1 });
                } else if (HAL[ex]) {
                    this.groups.push({ type: "acylhalide", carbon: c, het: x, oxo, alkyl: -1 });
                } else fail(`C(=O)-${ex}`);
            } else {
                const kinds = hetAc.map(n => this.el(n)).sort().join("");
                if (!["NO", "NN", "OO"].includes(kinds)) fail("carbonic acid derivative");
                for (const n of hetAc) if (this.el(n) === "O" && m.atoms[n].nb.length === 1) fail("carbonic/carbamic acid");
                this.special.add(c);
                if (kinds === "NO") {
                    // Carbamat-Ester R-O-C(=O)-NR'2: als Hauptgruppe "R N-R'-carbamate"
                    const o = hetAc.find(n => this.el(n) === "O")!, nN = hetAc.find(n => this.el(n) === "N")!;
                    const r = m.atoms[o].nb.find(n => n !== c)!;
                    if (this.el(r) === "C" && this.oxoOf(r) < 0 && m.atoms[nN].nb.every(n => n === c || (this.el(n) === "C" && this.oxoOf(n) < 0)))
                        this.groups.push({ type: "carbamate", carbon: c, het: o, oxo, alkyl: r, n: nN });
                }
            }
        }
        // Sulfonyl-Schwefel zuerst: O, N und Halogene unten hängen davon ab
        for (let i = 0; i < N; i++) {
            const a = m.atoms[i];
            if (a.el !== "S" || this.inRing(i)) continue;
            const dO = a.nb.filter(n => this.el(n) === "O" && m.order(i, n) === 2 && m.atoms[n].nb.length === 1);
            if (dO.length !== 2) continue;
            const rest = a.nb.filter(n => !dO.includes(n));
            if (rest.length !== 2 || rest.some(n => m.order(i, n) !== 1)) fail("sulfur");
            const skel = rest.filter(n => this.el(n) === "C" || this.inRing(n));
            this.sulfonyl.add(i);
            if (skel.length === 2) continue;                                          // Sulfon, N-Sulfonyl am Ring
            if (!skel.length) fail("sulfuric acid derivative");
            const x = rest.find(n => !skel.includes(n))!, ex = this.el(x);
            if (ex === "O") {
                const xo = m.atoms[x].nb.filter(n => n !== i);
                if (!xo.length) {
                    if (m.atoms[x].charge === -1) { this.groups.push({ type: "sulfonate", carbon: i, het: x, oxo: -1, alkyl: -1 }); continue; }
                    if (m.atoms[x].h !== 1) fail("sulfonate");
                    this.groups.push({ type: "sacid", carbon: i, het: x, oxo: -1, alkyl: -1 });
                } else {
                    const r = xo[0];
                    if (xo.length > 1 || this.el(r) !== "C" || this.oxoOf(r) >= 0) fail("sulfonic anhydride or unusual ester");
                    this.groups.push({ type: "sester", carbon: i, het: x, oxo: -1, alkyl: r });
                }
            } else if (ex === "N") this.groups.push({ type: "samide", carbon: i, het: x, oxo: -1, alkyl: -1 });
            else if (HAL[ex]) this.groups.push({ type: "shalide", carbon: i, het: x, oxo: -1, alkyl: -1 });
            else fail("sulfonic acid derivative");
        }
        // Schwefel (Sulfid, Thiol), Sauerstoff, Stickstoff, Halogene, Si/Sn prüfen
        const acylLike = (n: number) => this.oxoOf(n) >= 0 || this.special.has(n);
        const acylN = (n: number) => this.el(n) === "N" && !this.inRing(n) && m.atoms[n].nb.some(x => acylLike(x) || this.sulfonyl.has(x));
        for (let i = 0; i < N; i++) {
            const a = m.atoms[i], el = a.el;
            if (this.nitro.has(i) || a.nb.some(star)) continue;
            if (el === "S") {
                if (this.sulfonyl.has(i)) continue;
                const dO = a.nb.filter(n => this.el(n) === "O" && m.order(i, n) === 2 && m.atoms[n].nb.length === 1);
                if (this.inRing(i)) { if (dO.length) fail("ring S-oxide"); continue; }
                if (dO.length) fail("sulfoxide");
                if (a.nb.some(n => m.order(i, n) !== 1) || a.nb.some(n => this.el(n) !== "C")) fail("sulfur");
                if (a.nb.length === 1 && a.charge === -1) this.groups.push({ type: "thiolate", carbon: -1, het: i, oxo: -1, alkyl: -1 });
                else if (a.nb.length === 1 && a.h === 1) this.groups.push({ type: "thiol", carbon: -1, het: i, oxo: -1, alkyl: -1 });
                else if (a.nb.length !== 2) fail("sulfur");
                continue;
            }
            if (el === "O") {
                if (this.inRing(i)) continue;
                if (a.nb.length === 1 && m.order(i, a.nb[0]) === 2) {
                    const n = a.nb[0];
                    if (this.el(n) === "C" && (this.oxoOf(n) === i)) continue;
                    if (this.sulfonyl.has(n) || this.el(n) === "S") continue;
                    fail("X=O");
                }
                const nOk = (n: number) => this.el(n) === "N" && (this.inRing(n) || this.imineN.has(n) || acylN(n));
                if (a.nb.length === 1) {
                    const n = a.nb[0];
                    if (a.charge === -1) {
                        if (this.anionC.has(n) || this.sulfonyl.has(n)) continue;
                        if (this.el(n) === "C") { this.groups.push({ type: "olate", carbon: -1, het: i, oxo: -1, alkyl: -1 }); continue; }
                        fail("oxygen");
                    }
                    if (a.h !== 1) fail("oxygen");
                    if (this.acidC.has(n) || this.sulfonyl.has(n)) continue;
                    if (this.el(n) === "C") { this.groups.push({ type: "alcohol", carbon: -1, het: i, oxo: -1, alkyl: -1 }); continue; }
                    if (nOk(n)) continue;                                                    // N-OH: Ring, Oxim, Hydroxamsäure
                    fail("hydroxy on heteroatom");
                }
                if (a.nb.length === 2) {
                    const ok = (n: number) => { const e = this.el(n); return e === "C" || e === "Si" || e === "Sn" || this.sulfonyl.has(n) || nOk(n); };
                    if (!a.nb.every(ok) || a.nb.filter(n => this.el(n) !== "C").length > 1) fail("O-heteroatom");
                    continue;
                }
                fail("oxygen");
            }
            if (el === "N") {
                if (this.inRing(i)) {
                    for (const n of a.nb) {
                        if (this.ringBond(i, n) || ["C", "O"].includes(this.el(n)) || this.sulfonyl.has(n)) continue;
                        if (this.el(n) === "N" && !this.inRing(n) && m.order(i, n) === 1) continue;     // N-Amino, Hydrazon
                        fail("N-substituent");
                    }
                    continue;
                }
                if (a.nb.some(n => this.nitrileC.has(n) && m.order(i, n) === 3)) continue;
                if (this.imineN.has(i)) continue;                                            // bei den Imin-C geprüft
                if (a.nb.some(n => m.order(i, n) !== 1)) fail("N multiple bond");
                if (a.nb.some(n => this.nitrileC.has(n))) fail("cyanamide");
                if (a.nb.some(n => this.el(n) === "S" && !this.sulfonyl.has(n))) fail("N-S");
                const acyl = a.nb.filter(n => acylLike(n) || this.sulfonyl.has(n));
                if (acyl.length > 1) fail("imide");
                const het = a.nb.filter(n => this.el(n) !== "C" && !this.sulfonyl.has(n));
                if (acyl.length === 1) {                                                     // Amid-, Carbamat-, Sulfonamid-N
                    if (het.length > 1 || het.some(n => this.el(n) !== "O")) fail("N-heteroatom");
                    continue;
                }
                if (het.length) {
                    if (het.length > 1 || this.el(het[0]) !== "N") fail("N-heteroatom");
                    if (this.imineN.has(het[0])) continue;                                    // R2N-N=C: Teil des Imin-Substituenten
                    if (!this.inRing(het[0])) fail("hydrazine");
                }
                this.groups.push({ type: "amine", carbon: -1, het: i, oxo: -1, alkyl: -1 });
                continue;
            }
            if (HAL[el]) {
                const n = a.nb[0];
                const onC = a.nb.length === 1 && this.el(n) === "C" && m.order(i, n) === 1;
                const onAcyl = a.nb.length === 1 && (this.oxoOf(n) >= 0 || this.sulfonyl.has(n));
                if (!onC && !onAcyl) fail("halogen");
                continue;
            }
            if (el === "Si" || el === "Sn") {
                if (a.nb.some(n => m.order(i, n) !== 1) || a.nb.some(n => !["C", "O"].includes(this.el(n)))) fail(el === "Si" ? "silicon" : "tin");
                continue;
            }
        }
        // Hauptgruppe; Harnstoffe und Carbonate dürfen nicht die höchste sein
        let best = SENIOR.length;
        for (const g of this.groups) best = Math.min(best, SENIOR.indexOf(g.type));
        let spec = SENIOR.length;
        for (const c of this.special) {
            if (this.groups.some(g => g.type === "carbamate" && g.carbon === c)) continue;
            const hasN = this.mol.atoms[c].nb.filter(n => this.el(n) === "N").length;
            spec = Math.min(spec, SENIOR.indexOf(hasN === 2 ? "amide" : "carbamate"));
        }
        if (spec < best) fail("urea or carbonate as principal group");
        this.principal = best < SENIOR.length ? SENIOR[best] : null;
        // Ringverbund-Kandidaten (zwei Ringsysteme über eine Einfachbindung)
        for (const b of this.mol.bonds) {
            if (b.order !== 1 || this.ringBond(b.a, b.b)) continue;
            const A = this.rs.systemOf.get(b.a), B = this.rs.systemOf.get(b.b);
            if (!A || !B || A === B || A.atoms.length !== B.atoms.length) continue;
            this.biphenyl.push({ a: b.a, b: b.b });
        }
    }

    private assemblyCache = new Map<string, RingParent | null>();
    private biphenylParents(sysAtom: number): RingParent[] {
        const out: RingParent[] = [];
        for (const { a, b } of this.biphenyl) {
            const A = this.rs.systemOf.get(a)!, B = this.rs.systemOf.get(b)!;
            if (!A.set.has(sysAtom) && !B.set.has(sysAtom)) continue;
            const k = `${a}-${b}`;
            if (!this.assemblyCache.has(k)) {
                let r: RingParent | null = null;
                try { r = buildAssembly(this.mol, this.ringParent(A), this.ringParent(B), a, b); } catch (e) { if (!(e instanceof Unsupported)) throw e; }
                this.assemblyCache.set(k, r);
            }
            const r = this.assemblyCache.get(k);
            if (r) out.push(r);
        }
        return out;
    }

    // ---------------- Ketten ----------------
    private chainable(c: number, ctx: Ctx): boolean {
        if (this.el(c) !== "C" || this.inRing(c) || this.special.has(c)) return false;
        if (this.nitrileC.has(c)) return ctx.main && this.principal === "nitrile";
        if (this.acidC.has(c)) return ctx.main && this.principal === "acid";
        if (this.anionC.has(c)) return ctx.main && this.principal === "carboxylate";
        return true;
    }
    private tree(start: number, ok: (c: number) => boolean, block: number): Set<number> {
        const seen = new Set<number>([start]);
        const st = [start];
        while (st.length) {
            const v = st.pop()!;
            for (const w of this.mol.atoms[v].nb) if (w !== block && !seen.has(w) && ok(w)) { seen.add(w); st.push(w); }
        }
        return seen;
    }
    private treePath(u: number, v: number, nodes: Set<number>): number[] {
        const prev = new Map<number, number>([[u, -1]]);
        const q = [u];
        while (q.length) {
            const x = q.shift()!;
            if (x === v) break;
            for (const w of this.mol.atoms[x].nb) if (nodes.has(w) && !prev.has(w)) { prev.set(w, x); q.push(w); }
        }
        const path: number[] = [];
        for (let x = v; x !== -1; x = prev.get(x)!) path.push(x);
        return path.reverse();
    }
    private leaves(nodes: Set<number>): number[] {
        const out = [...nodes].filter(v => this.mol.atoms[v].nb.filter(w => nodes.has(w)).length <= 1);
        return out;
    }
    private chainCand(path: number[], mode: "terminal" | "carbo"): Cand {
        return { kind: "chain", atoms: path, set: new Set(path), mode };
    }
    private chainNumberings(path: number[]): Num[] {
        const f: Num = new Map(path.map((a, i) => [a, String(i + 1)]));
        if (path.length === 1) return [f];
        const r: Num = new Map(path.map((a, i) => [a, String(path.length - i)]));
        return [f, r];
    }

    // ---------------- Bewertung eines Stammhydrids mit einer Nummerierung ----------------
    private evaluate(cand: Cand, num: Num, ctx: Ctx): Draft | null {
        const m = this.mol;
        const loc = (a: number) => num.get(a)!;
        const set = cand.set;
        const suffix: { site: number; loc: string; g?: Group }[] = [];
        const consumed = new Set<number>();
        const K = new Set<number>();
        const nGroups: { N: number; site: number; exclude: number }[] = [];
        const esters: { loc: string; alkyl: number; O: number }[] = [];
        const halides = new Set<string>();
        if (ctx.main && ctx.principal) {
            for (const g of ctx.pgroups) {
                if (CTYPE.has(g.type) || STYPE.has(g.type)) {
                    let site: number;
                    if (CTYPE.has(g.type) && cand.kind === "chain" && cand.mode === "terminal") {
                        if (!set.has(g.carbon)) continue;
                        site = g.carbon;
                        if (g.oxo >= 0) consumed.add(g.oxo);
                        if (g.het >= 0) consumed.add(g.het);
                    } else {
                        if (set.has(g.carbon)) return null;
                        const p = m.atoms[g.carbon].nb.find(x => set.has(x));
                        if (p === undefined) continue;
                        site = p;
                        consumed.add(g.carbon);
                    }
                    suffix.push({ site, loc: loc(site), g });
                    if (g.type === "ester" || g.type === "sester") esters.push({ loc: loc(site), alkyl: g.alkyl, O: g.het });
                    if (g.type === "amide" || g.type === "samide") nGroups.push({ N: g.het, site, exclude: g.carbon });
                    if (g.type === "acylhalide" || g.type === "shalide") halides.add(this.el(g.het));
                } else if (g.type === "ketone") {
                    if (!set.has(g.carbon)) continue;
                    suffix.push({ site: g.carbon, loc: loc(g.carbon), g });
                    consumed.add(g.oxo);
                    if (cand.kind === "ring") K.add(g.carbon);
                } else if (g.type === "imine") {
                    if (!set.has(g.carbon)) continue;
                    suffix.push({ site: g.carbon, loc: loc(g.carbon), g });
                    consumed.add(g.het);
                    if (cand.kind === "ring") K.add(g.carbon);
                    nGroups.push({ N: g.het, site: g.carbon, exclude: g.carbon });
                } else {
                    const p = m.atoms[g.het].nb.find(x => set.has(x));
                    if (p === undefined) continue;
                    suffix.push({ site: p, loc: loc(p), g });
                    consumed.add(g.het);
                    if (g.type === "amine") nGroups.push({ N: g.het, site: p, exclude: p });
                }
            }
            if (halides.size > 1) fail("mixed acyl halides");
        }
        const fv = ctx.fv;
        let fvLoc = "";
        if (fv) {
            if (!set.has(fv.site)) return null;
            fvLoc = loc(fv.site);
            suffix.push({ site: fv.site, loc: fvLoc });
            if (fv.kind === "oyl") consumed.add(this.oxoOf(fv.att));
            if (fv.order === 2 && cand.kind === "ring") K.add(fv.site);
        }
        const multi = ctx.multi;
        if (multi) for (const f of multi) {
            if (!set.has(f.att)) return null;
            suffix.push({ site: f.att, loc: loc(f.att) });
        }
        // Präfixe
        const prefixes: { loc: string; sub: SubName }[] = [];
        for (const p of cand.atoms) for (const x of m.atoms[p].nb) {
            if (set.has(x) || consumed.has(x)) continue;
            if (multi && multi.some(f => f.att === p && f.from === x)) continue;
            if (fv) {
                if ((fv.kind === "yl" || fv.kind === "oyl") && p === fv.att && x === fv.from) continue;
                if ((fv.kind === "carbonyl" || fv.kind === "sulfonyl") && p === fv.site && x === fv.att) continue;
            }
            prefixes.push({ loc: loc(p), sub: this.sub(x, p) });
        }
        const multiN = nGroups.length > 1;
        for (const ng of nGroups) for (const x of m.atoms[ng.N].nb) {
            if (x === ng.exclude) continue;
            prefixes.push({ loc: multiN ? "N" + loc(ng.site) : "N", sub: this.sub(x, ng.N) });
        }
        // Mehrfachbindungen / Hydrierung
        let desc: RingDesc | null = null;
        let ene: string[] = [], yne: string[] = [];
        const ezBonds: [number, number][] = [];
        if (cand.kind === "ring") {
            desc = cand.ring!.describe(num, K);
            if (!desc) return null;
            ene = desc.ene; yne = desc.yne;
            for (const a of cand.atoms) for (const b of m.atoms[a].nb) if (a < b && set.has(b) && m.order(a, b) === 2) ezBonds.push([a, b]);
        } else {
            for (let i = 0; i + 1 < cand.atoms.length; i++) {
                const a = cand.atoms[i], b = cand.atoms[i + 1], o = m.order(a, b);
                const l = locKey(loc(a)) < locKey(loc(b)) ? loc(a) : loc(b);
                if (o === 2) { ene.push(l); ezBonds.push([a, b]); } else if (o === 3) yne.push(l);
            }
        }
        // Stereodeskriptoren
        const stereo: { loc: string; d: string }[] = [];
        if (this.stereo) {
            for (const a of cand.atoms) { const d = this.stereo.centers.get(a); if (d) stereo.push({ loc: loc(a), d }); }
            for (const [a, b] of ezBonds) {
                const d = this.stereo.bonds.get(m.bondIndex(a, b));
                if (d) stereo.push({ loc: locKey(loc(a)) < locKey(loc(b)) ? loc(a) : loc(b), d });
            }
            // exozyklische Doppelbindungen (Ylidene, Imin-N): Lokant des Stammatoms. Die Bindung eines Ylidene-Substituenten
            // zu seinem Anknüpfungsatom nennt der Stamm; hängt er an einem Heteroatom-Präfix ("amino"), nennt sie der
            // Substituent selbst: "[(E)-phenylmethylidene]amino"
            for (const a of cand.atoms) for (const x of m.atoms[a].nb) {
                if (set.has(x) || m.order(a, x) !== 2 || (fv && a === fv.att && x === fv.from && this.el(x) === "C")) continue;
                const d = this.stereo.bonds.get(m.bondIndex(a, x));
                if (d) stereo.push({ loc: loc(a), d });
            }
        }
        const n = cand.atoms.length;
        const parentKey = cand.kind === "ring" ? [0, ...cand.ring!.key] : [1, -n, -(ene.length + yne.length), -ene.length];
        const nP = ctx.main ? suffix.length : 0;
        const preGroups = this.groupPrefixes(prefixes);
        const first = preGroups.length ? keys(preGroups[0].locs) : [];
        const esterAlkyls = esters.map(e => ({ loc: e.loc, sub: this.sub(e.alkyl, e.O) }));
        const esterKey = esterAlkyls.slice().sort((a, b) => alphaKey(a.sub.text) < alphaKey(b.sub.text) ? -1 : 1).map(e => locKey(e.loc));
        const key: KeyPart[] = [
            -nP, ...parentKey,
            keys(desc?.indicated ?? []), keys(suffix.map(s => s.loc)), keys(desc?.added ?? []),
            keys([...(desc?.hydro ?? []), ...ene, ...yne]), keys(ene),
            -prefixes.length, keys(prefixes.map(p => p.loc)), first, esterKey,
        ];
        let cached: string | null = null;
        let subName: SubName | undefined;
        const render = (): string => {
            if (cached !== null) return cached;
            const r = this.render({ cand, ctx, suffix, prefixes, preGroups, desc, ene, yne, stereo, esterAlkyls, halide: [...halides][0], fvLoc });
            cached = r.text; subName = r.sub;
            return cached;
        };
        // Lokanten der Atome (für κ/η): Stammatome, Atome der Hauptgruppen, direkte Präfix-Atome
        const locs = () => {
            const out = new Map<number, string>();
            for (const a of cand.atoms) out.set(a, loc(a));
            for (const s of suffix) if (s.g) for (const x of [s.g.het, s.g.oxo, s.g.carbon]) if (x >= 0 && !out.has(x)) out.set(x, s.loc);
            for (const a of cand.atoms) for (const x of m.atoms[a].nb) if (!out.has(x)) {
                out.set(x, loc(a));
                for (const y of m.atoms[x].nb) if (!out.has(y) && !set.has(y) && m.atoms[y].nb.length === 1) out.set(y, loc(a));
            }
            return out;
        };
        const d: Draft = { key, name: render, locs, parent: cand.atoms, subs: [...prefixes.map(p => p.sub), ...esterAlkyls.map(e => e.sub)] };
        Object.defineProperty(d, "text", { get: () => { render(); return subName; } });
        return d;
    }

    groupPrefixes(list: { loc: string; sub: SubName }[]) {
        const map = new Map<string, { sub: SubName; locs: string[] }>();
        for (const p of list) {
            const g = map.get(p.sub.text);
            if (g) g.locs.push(p.loc); else map.set(p.sub.text, { sub: p.sub, locs: [p.loc] });
        }
        return [...map.values()].sort((a, b) => {
            const x = alphaKey(a.sub.text), y = alphaKey(b.sub.text);
            return x < y ? -1 : x > y ? 1 : a.sub.text < b.sub.text ? -1 : 1;
        });
    }

    prefixString(groups: { sub: SubName; locs: string[] }[], omit: boolean): string {
        let out = "";
        for (const g of groups) {
            const k = g.locs.length;
            const br = g.sub.compound || g.sub.locant;
            let word: string;
            if (k === 1) word = br ? wrap(g.sub.text) : g.sub.text;
            else if (g.sub.compound) word = multK(k) + wrap(g.sub.text);
            else if (br) word = mult(k) + wrap(g.sub.text);
            else word = mult(k) + (/^(tert|sec)-/.test(g.sub.text) ? "-" : "") + g.sub.text;
            const hasN = g.locs.some(l => /^N/.test(l));
            const locs = omit && !hasN ? "" : locList(g.locs) + "-";
            // ohne Lokanten trennen Klammern die Präfixe: "[aryl](imino)methyl", nicht "[aryl]iminomethyl"
            if (!locs && out && !br) word = "(" + word + ")";
            out += (out && locs ? "-" : "") + locs + word;
        }
        return out;
    }

    // ---------------- Namen zusammensetzen ----------------
    private render(o: {
        cand: Cand; ctx: Ctx; suffix: { site: number; loc: string; g?: Group }[]; prefixes: { loc: string; sub: SubName }[];
        preGroups: { sub: SubName; locs: string[] }[]; desc: RingDesc | null; ene: string[]; yne: string[];
        stereo: { loc: string; d: string }[]; esterAlkyls: { loc: string; sub: SubName }[]; halide?: string; fvLoc: string;
    }): { text: string; sub?: SubName } {
        const { cand, ctx, suffix, prefixes, preGroups, desc, ene, yne } = o;
        const n = cand.atoms.length;
        const fv = ctx.fv;
        const ring = cand.ring;
        const ptype = ctx.main ? ctx.principal : null;
        const nSuf = suffix.length;
        const terminal = cand.kind === "chain" && cand.mode === "terminal" && !!ptype && CTYPE.has(ptype) && nSuf > 0;
        // Lokanten weglassen?
        let omitPre = false, omitSuf = false, omitEne = false;
        const cPre = prefixes.filter(p => !/^N/.test(p.loc)).length;      // N-Substituenten zählen nicht
        if (cand.kind === "chain") {
            if (n === 1) omitPre = omitSuf = omitEne = true;
            else if (n === 2) { omitEne = true; if (cPre + nSuf <= 1) omitPre = omitSuf = true; }
            if (terminal || fv?.kind === "oyl") omitSuf = true;
        } else if (ring!.monoSym) {
            const mods = cPre + nSuf + (ring!.family === "carbocycle" ? ene.length + yne.length : 0);
            if (mods <= 1) omitPre = omitSuf = omitEne = true;
        }
        const ringCore = () => ring!.family === "carbocycle" && omitEne ? hydride(ring!.name, ene, yne, true) : desc!.core;
        // Trivialnamen
        let retained: string | null = null;
        let sub: SubName | undefined;
        const benz = ring?.family === "benzene";
        if (benz && nSuf === 1) {
            if (ptype && !fv) {
                retained = ({ carboxylate: "benzoate", olate: "phenolate", acid: "benzoic acid", ester: "benzoate", amide: "benzamide", nitrile: "benzonitrile", aldehyde: "benzaldehyde",
                    acylhalide: `benzoyl ${HALIDE[o.halide ?? "Cl"]}`, alcohol: "phenol", amine: "aniline" } as Record<string, string>)[ptype] ?? null;
            }
        }
        if (cand.kind === "chain" && terminal && !ene.length && !yne.length && (n === 1 || n === 2)) {
            const one = nSuf === 1;
            if (n === 2 && one) retained = ({ carboxylate: "acetate", acid: "acetic acid", ester: "acetate", amide: "acetamide", nitrile: "acetonitrile", aldehyde: "acetaldehyde",
                acylhalide: `acetyl ${HALIDE[o.halide ?? "Cl"]}` } as Record<string, string>)[ptype!] ?? null;
            if (n === 2 && nSuf === 2 && (ptype === "acid" || ptype === "ester" || ptype === "carboxylate")) retained = ptype === "acid" ? "oxalic acid" : "oxalate";
            if (n === 1 && one) retained = ({ carboxylate: "formate", acid: "formic acid", ester: "formate", amide: "formamide", aldehyde: "formaldehyde" } as Record<string, string>)[ptype!] ?? null;
            if (retained) omitPre = !prefixes.some(p => /^N/.test(p.loc)) && preGroups.length <= 1;
        }
        if (fv?.kind === "oyl" && !ene.length && !yne.length && (n === 1 || n === 2)) { retained = n === 1 ? "formyl" : "acetyl"; omitPre = preGroups.length <= 1; }
        if (fv?.kind === "carbonyl" && benz) retained = "benzoyl";

        let pre = this.prefixString(preGroups, omitPre);
        const st = o.stereo.length ? "(" + o.stereo.sort((a, b) => locKey(a.loc) - locKey(b.loc)).map(s => (n === 1 && cand.kind === "chain" ? "" : s.loc) + s.d).join(",") + ")-" : "";
        let body: string;
        const sufLocs = (extra = "") => omitSuf ? "" : `-${locList(suffix.map(s => s.loc))}${extra}-`;
        const multi = ctx.multi;
        if (multi) {
            const k = multi.length;
            const ls = locList(suffix.map(s => s.loc));
            if (cand.kind === "chain") {
                const stem = alkStem(n);
                if (!stem) fail("chain length");
                if (n === 1 && k === 2) { if (pre) fail("substituted methylene"); body = "methylene"; }
                else body = attach(hydride(stem, ene, yne, false), `-${ls}-${mult(k)}yl`);
            } else if (benz && k === 2) body = `${ls}-phenylene`;
            else {
                const s = `-${ls}-${mult(k)}yl`;
                body = ring!.bracket ? `[${attach(ringCore(), s).slice(0, -s.length)}]${s}` : attach(ringCore(), s);
                if (desc!.pre) body = desc!.pre + (/^[\d[]/.test(body) ? "-" : "") + body;
            }
        } else if (retained) {
            body = retained;
        } else if (fv) {
            const fvl = o.fvLoc;
            const yl = fv.order === 2 ? "ylidene" : fv.order === 3 ? "ylidyne" : "yl";
            if (cand.kind === "chain") {
                const stem = alkStem(n);
                if (!stem) fail("chain length");
                if (fv.kind === "yl") {
                    if (!ene.length && !yne.length && fvl === "1") body = stem + yl;
                    else body = attach(hydride(stem, ene, yne, omitEne), omitSuf ? yl : `-${fvl}-${yl}`);
                } else if (fv.kind === "oyl") body = attach(hydride(stem, ene, yne, omitEne), "oyl");
                else if (fv.kind === "sulfonyl") body = attach(hydride(stem, ene, yne, omitEne), omitSuf ? "sulfonyl" : `-${fvl}-sulfonyl`);
                else fail("chain carbonyl");
            } else {
                const core = ringCore();
                const word = fv.kind === "yl" ? yl : fv.kind;
                if (fv.kind === "yl" && benz) body = "phenyl";
                else if (fv.kind === "yl" && ring!.family === "carbocycle" && !ene.length && !yne.length && fvl === "1") body = ring!.name + yl;
                else {
                    const s = omitSuf ? word : `-${fvl}-${word}`;
                    body = ring!.bracket && !omitSuf ? `[${attach(core, s).slice(0, -s.length)}]${s}` : attach(core, s);
                }
                if (desc!.pre) body = desc!.pre + (/^[\d[]/.test(body) ? "-" : "") + body;
            }
        } else {
            // Stammhydrid + Suffix
            let core: string;
            if (cand.kind === "chain") {
                const stem = alkStem(n);
                if (!stem) fail("chain length");
                core = hydride(stem, ene, yne, omitEne);
            } else core = ringCore();
            let suf = "";
            if (ptype && nSuf) {
                const carbo = cand.kind === "ring" || cand.mode === "carbo";
                suf = this.suffixWord(ptype, carbo, nSuf, o.halide);
                const added = desc?.added.length ? `(${locList(desc.added).split(",").map(l => l + "H").join(",")})` : "";
                if (!(terminal)) suf = sufLocs(added) + suf;
                else if (added) suf = sufLocs(added) + suf;
            }
            if (ring?.bracket && suf.startsWith("-")) body = `[${attach(core, suf).slice(0, -suf.length)}]${suf}`;
            else body = suf ? attach(core, suf) : core;
            if (desc?.pre) body = desc.pre + (/^[\d[]/.test(body) ? "-" : "") + body;
        }
        const mk = ctx.main ? this.mark : "";
        let text = pre + (pre && (mk || /^\d/.test(body) || /κ[^()[\]{}]*$/.test(pre)) ? "-" : "") + mk + body;
        if (st) text = st + text;
        if (ctx.main && (ptype === "ester" || ptype === "sester") && o.esterAlkyls.length) {
            const groups = new Map<string, { sub: SubName; locs: string[] }>();
            for (const e of o.esterAlkyls) {
                const g = groups.get(e.sub.text);
                if (g) g.locs.push(e.loc); else groups.set(e.sub.text, { sub: e.sub, locs: [e.loc] });
            }
            const arr = [...groups.values()].sort((a, b) => alphaKey(a.sub.text) < alphaKey(b.sub.text) ? -1 : 1);
            let words: string;
            if (arr.length === 1) {
                const g = arr[0], k = g.locs.length;
                const br = g.sub.compound || g.sub.locant;
                words = k === 1 ? g.sub.text : g.sub.compound ? multK(k) + wrap(g.sub.text) : br ? mult(k) + wrap(g.sub.text) : mult(k) + g.sub.text;
            } else {
                words = arr.map(g => {
                    const k = g.locs.length;
                    const br = g.sub.compound || g.sub.locant;
                    const w = k === 1 ? (br ? wrap(g.sub.text) : g.sub.text) : g.sub.compound ? multK(k) + wrap(g.sub.text) : br ? mult(k) + wrap(g.sub.text) : mult(k) + g.sub.text;
                    return `${locList(g.locs)}-${w}`;
                }).join(" ");
            }
            text = words + " " + text;
        }
        // Substituentenname (für die Rekursion)
        if (multi) sub = { text, compound: prefixes.length > 0 || !!st, locant: /\d/.test(text) };
        if (fv) {
            sub = { text, compound: prefixes.length > 0 || fv.kind === "sulfonyl" || (fv.kind === "carbonyl" && !benz), locant: /\d/.test(text) };
            if (fv.kind === "yl" && fv.order === 1) {
                if (cand.kind === "chain" && !ene.length && !yne.length && o.fvLoc === "1" && n <= 4) sub.oxy = st + pre + (pre && /^\d/.test(alkStem(n)) ? "-" : "") + alkStem(n) + "oxy";
                if (benz) sub.oxy = st + pre + "phenoxy";
            }
            if (fv.kind === "oyl" || fv.kind === "carbonyl" || fv.kind === "sulfonyl") {
                sub.acyl = true;
                sub.amido = text.endsWith("acetyl") ? text.slice(0, -6) + "acetamido"
                    : text.endsWith("formyl") ? text.slice(0, -6) + "formamido"
                    : text.endsWith("benzoyl") ? text.slice(0, -7) + "benzamido"
                    : text.endsWith("oyl") ? text.slice(0, -3) + "amido"
                    : text.endsWith("carbonyl") ? text.slice(0, -8) + "carboxamido"
                    : text.endsWith("sulfonyl") ? text.slice(0, -8) + "sulfonamido" : undefined;
            }
        }
        return { text, sub };
    }

    private suffixWord(t: GType, carbo: boolean, k: number, halide?: string): string {
        const m = k > 1 ? mult(k) : "";
        const X = HALIDE[halide ?? "Cl"];
        switch (t) {
            case "carboxylate": return carbo ? m + "carboxylate" : m + "oate";
            case "sulfonate": return m + "sulfonate";
            case "olate": return k > 1 ? multEnding(k, "olate") : "olate";
            case "thiolate": return m + "thiolate";
            case "acid": return carbo ? m + "carboxylic acid" : m + "oic acid";
            case "ester": return carbo ? m + "carboxylate" : m + "oate";
            case "acylhalide": return carbo ? `${m}carbonyl ${m}${X}` : `${m}oyl ${m}${X}`;
            case "amide": return carbo ? m + "carboxamide" : m + "amide";
            case "nitrile": return carbo ? m + "carbonitrile" : m + "nitrile";
            case "aldehyde": return carbo ? m + "carbaldehyde" : m + "al";
            case "ketone": return k > 1 ? multEnding(k, "one") : "one";
            case "alcohol": return k > 1 ? multEnding(k, "ol") : "ol";
            case "thiol": return m + "thiol";
            case "amine": return m + "amine";
            case "imine": return m + "imine";
            case "sacid": return m + "sulfonic acid";
            case "sester": return m + "sulfonate";
            case "shalide": return `${m}sulfonyl ${m}${X}`;
            case "samide": return m + "sulfonamide";
            case "carbamate": fail("carbamate suffix");
        }
    }

    // ---------------- Stammhydrid wählen ----------------
    lastError = "";
    private best(cands: Cand[], ctx: Ctx): Draft | null {
        let best: Draft | null = null;
        for (const c of cands) {
            const nums = c.kind === "ring" ? c.ring!.numberings : this.chainNumberings(c.atoms);
            for (const num of nums) {
                let d: Draft | null = null;
                try { d = this.evaluate(c, num, ctx); }
                catch (e) { if (!(e instanceof Unsupported)) throw e; this.lastError = e.message; break; }
                if (d && (!best || cmpKey(d, best) < 0)) best = d;
            }
        }
        return best;
    }

    nameMolecule(): string {
        const ctx: Ctx = { main: true, principal: this.principal, pgroups: this.groups.filter(g => g.type === this.principal) };
        if (this.principal === "carbamate") {
            // Funktionsklassenname: "<O-Rest> <N-Substituenten>carbamate"
            if (ctx.pgroups.length > 1) fail("several carbamates");
            const g = ctx.pgroups[0];
            const alkyl = this.sub(g.alkyl, g.het);
            const nsubs = this.mol.atoms[g.n!].nb.filter(x => x !== g.carbon).map(x => ({ loc: "N", sub: this.sub(x, g.n!) }));
            return `${alkyl.text} ${this.prefixString(this.groupPrefixes(nsubs), false)}carbamate`;
        }
        const cands: Cand[] = [];
        for (const sys of this.rs.systems) {
            let rp: RingParent;
            try { rp = this.ringParent(sys); } catch (e) { if (!(e instanceof Unsupported)) throw e; this.lastError = e.message; continue; }
            cands.push({ kind: "ring", atoms: rp.atoms, set: rp.set, ring: rp });
        }
        for (const { a, b } of this.biphenyl) for (const bp of this.biphenylParents(a)) if (bp.junction![0] === a && bp.junction![1] === b) cands.push({ kind: "ring", atoms: bp.atoms, set: bp.set, ring: bp });
        // Ketten: Pfade zwischen Blättern im Baum der kettenfähigen Kohlenstoffe
        const ok = (c: number) => this.chainable(c, ctx);
        const seen = new Set<number>();
        for (let c = 0; c < this.mol.atoms.length; c++) {
            if (seen.has(c) || !ok(c)) continue;
            const t = this.tree(c, ok, -1);
            t.forEach(x => seen.add(x));
            const lv = this.leaves(t);
            if (t.size === 1) { cands.push(this.chainCand([c], "terminal")); continue; }
            for (let i = 0; i < lv.length; i++) for (let j = i + 1; j < lv.length; j++) cands.push(this.chainCand(this.treePath(lv[i], lv[j], t), "terminal"));
            if (cands.length > 4000) fail("too many chains");
        }
        // Carbonsäure-artige Suffixe an Ketten mit mehr als zwei Gruppen: "-carboxylic acid"
        if (this.principal && CTYPE.has(this.principal)) {
            const pc = new Set(ctx.pgroups.map(g => g.carbon));
            const ok2 = (c: number) => ok(c) && !pc.has(c);
            const seen2 = new Set<number>();
            for (let c = 0; c < this.mol.atoms.length; c++) {
                if (seen2.has(c) || !ok2(c)) continue;
                const t = this.tree(c, ok2, -1);
                t.forEach(x => seen2.add(x));
                const count = [...pc].filter(g => this.mol.atoms[g].nb.some(x => t.has(x))).length;
                if (count < 3) continue;
                const lv = this.leaves(t);
                if (t.size === 1) cands.push(this.chainCand([c], "carbo"));
                for (let i = 0; i < lv.length; i++) for (let j = i + 1; j < lv.length; j++) {
                    const p = this.treePath(lv[i], lv[j], t);
                    if ([...pc].filter(g => this.mol.atoms[g].nb.some(x => p.includes(x))).length >= 3) cands.push(this.chainCand(p, "carbo"));
                }
            }
        }
        const d = this.best(cands, ctx);
        if (!d) fail(this.lastError || "no parent");
        this.lastDraft = d;
        return d.name();
    }

    // ---------------- Substituenten ----------------
    sub(att: number, from: number): SubName {
        const key = `${from}>${att}` + (this.kappaHook && this.depth ? "k" : "");
        const c = this.subCache.get(key);
        if (c) { if (c instanceof Unsupported) throw c; this.noteKappa(c.kappaAtoms); return c; }
        const frame = new Set<number>();
        this.kFrames.push(frame);
        let r: SubName;
        try {
            r = this.kappaSimple(this.subUncached(att, from), att);
            for (const a of r.kappaAtoms ?? []) frame.add(a);
            if (frame.size) r = { ...r, kappaAtoms: [...frame] };
            this.subCache.set(key, r);
        } catch (e) {
            if (e instanceof Unsupported) this.subCache.set(key, e);
            throw e;
        } finally { this.kFrames.pop(); }
        this.noteKappa(r.kappaAtoms);
        return r;
    }
    private noteKappa(atoms?: number[]) {
        const f = this.kFrames[this.kFrames.length - 1];
        if (f && atoms) for (const a of atoms) f.add(a);
    }
    // κ an einfachen Gruppen im Inneren eines Substituenten: "2-amino-κN-ethyl", "carboxylato-κO-methyl", "3-oxo-κO-but-1-en-1-yl"
    private kappaSimple(r: SubName, att: number): SubName {
        if (!this.kappaHook || !this.depth || r.kappaAtoms?.length) return r;
        const el = this.el(att);
        let atoms: number[];
        if (["N", "O", "S", "P"].includes(el)) atoms = [att];
        else if (el === "C" && /carboxylato$|carboxy$/.test(r.text)) atoms = this.mol.atoms[att].nb.filter(n => this.el(n) === "O");
        else return r;
        const k = this.kappaHook(atoms, null);
        if (!k.text) return r;
        return { ...r, text: r.text + "-" + k.text, kappaAtoms: k.atoms };
    }

    // Substituent mit mehreren freien Valenzen (Einfachbindungen zu "from"): Brückenglied in multiplikativen Namen,
    // Metallacyclus ("butane-1,4-diyl"). Alle Anknüpfungsatome in einer Kette oder einem Ringsystem.
    multiSub(sites: MultiFv[]): SubName {
        const m = this.mol;
        if (sites.some(f => m.order(f.att, f.from) !== 1)) fail("multiple bond to linker");
        const ctx: Ctx = { main: false, principal: null, pgroups: [], multi: sites };
        const cands: Cand[] = [];
        const atts = sites.map(f => f.att);
        if (atts.every(a => this.inRing(a))) {
            const sys = this.rs.systemOf.get(atts[0])!;
            if (atts.every(a => sys.set.has(a))) { const rp = this.ringParent(sys); cands.push({ kind: "ring", atoms: rp.atoms, set: rp.set, ring: rp }); }
            for (const bp of this.biphenylParents(atts[0])) if (atts.every(a => bp.set.has(a))) cands.push({ kind: "ring", atoms: bp.atoms, set: bp.set, ring: bp });
        } else if (atts.every(a => !this.inRing(a))) {
            const ok = (c: number) => this.chainable(c, ctx);
            if (!atts.every(ok)) fail("linker");
            const t = this.tree(atts[0], ok, -1);
            if (!atts.every(a => t.has(a))) fail("linker");
            const ends = [...new Set([...this.leaves(t), ...atts])];
            if (t.size === 1) cands.push(this.chainCand([atts[0]], "terminal"));
            for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
                const p = this.treePath(ends[i], ends[j], t);
                if (atts.every(a => p.includes(a))) cands.push(this.chainCand(p, "terminal"));
            }
        }
        if (!cands.length) fail("linker");
        const d = this.best(cands, ctx);
        if (!d) fail(this.lastError || "linker");
        d.name();
        this.lastDraft = d;
        return d.text!;
    }

    composeList(subs: SubName[]): string {
        const groups = this.groupPrefixes(subs.map(s => ({ loc: "", sub: s })));
        return groups.map((g, i) => {
            const k = g.locs.length;
            const br = g.sub.compound || g.sub.locant;
            let w = k === 1 ? (br ? wrap(g.sub.text) : g.sub.text) : g.sub.compound ? multK(k) + wrap(g.sub.text) : br ? mult(k) + wrap(g.sub.text)
                : mult(k) + (/^(tert|sec)-/.test(g.sub.text) ? "-" : "") + g.sub.text;
            if (i > 0 && !br) w = "(" + w + ")";
            return w;
        }).join("");
    }

    private oxyName(r: SubName): SubName {
        if (r.oxy) return { text: r.oxy, compound: r.compound, locant: r.locant };
        const br = r.compound || r.locant;
        return { text: (br ? wrap(r.text) : r.text) + "oxy", compound: true, locant: r.locant };
    }

    private subUncached(att: number, from: number): SubName {
        const m = this.mol, A = m.atoms[att], el = A.el;
        const ord = m.order(from, att);
        if (HAL[el]) return simple(HAL[el]);
        if (this.nitro.has(att)) return simple("nitro");
        if (el === "O" && !this.inRing(att)) {
            if (ord === 2) return simple("oxo");
            const others = A.nb.filter(n => n !== from);
            if (!others.length) return simple(A.charge === -1 ? "oxido" : "hydroxy");
            const r = others[0];
            if (this.el(r) === "Si" || this.el(r) === "Sn" || (this.el(r) === "C" && (this.oxoOf(r) >= 0 || this.special.has(r))) || this.sulfonyl.has(r)) {
                const g = this.sub(r, att);
                const br = g.compound || g.locant;
                return { text: (br ? wrap(g.text) : g.text) + "oxy", compound: true, locant: g.locant };
            }
            return this.oxyName(this.sub(r, att));
        }
        if (el === "S" && !this.inRing(att)) {
            if (ord === 2) return simple("sulfanylidene");
            if (this.sulfonyl.has(att)) {
                const r = A.nb.find(n => n !== from && this.mol.order(att, n) === 1)!;
                const er = this.el(r);
                if (er === "N" && !this.inRing(r)) {
                    const ns = m.atoms[r].nb.filter(n => n !== att).map(n => this.sub(n, r));
                    if (!ns.length) return simple("sulfamoyl");
                    return { text: this.composeList(ns) + "sulfamoyl", compound: true, locant: ns.some(s => s.locant) };
                }
                if (er === "O" && !this.inRing(r)) {
                    const ro = m.atoms[r].nb.find(n => n !== att);
                    if (ro === undefined) return simple(m.atoms[r].charge === -1 ? "sulfonato" : "sulfo");
                    const rn = this.oxyName(this.sub(ro, r));
                    return { text: (rn.compound || rn.locant ? wrap(rn.text) : rn.text) + "sulfonyl", compound: true, locant: rn.locant };
                }
                if (HAL[er]) return { text: HAL[er] + "sulfonyl", compound: true, locant: false };
                if (er !== "C" && !this.inRing(r)) fail("sulfonyl");
                return this.named(att, from, r, "sulfonyl");
            }
            const others = A.nb.filter(n => n !== from);
            if (!others.length) return simple(A.charge === -1 ? "sulfido" : "sulfanyl");
            const g = this.sub(others[0], att);
            const br = g.compound || g.locant;
            return { text: (br ? wrap(g.text) : g.text) + "sulfanyl", compound: true, locant: g.locant };
        }
        if (el === "N" && !this.inRing(att)) {
            const others = A.nb.filter(n => n !== from);
            if (ord === 2) {                                                         // =N-R: imino, (R-imino)
                if (!others.length) return simple("imino");
                const s2 = others.map(x => this.sub(x, att));
                return { text: this.composeList(s2) + "imino", compound: true, locant: s2.some(x => x.locant) };
            }
            if (ord !== 1) fail("N multiple bond");
            if (!others.length) return simple("amino");
            const subs = others.map(x => this.sub(x, att));
            const acyl = subs.filter(s => s.acyl && s.amido);
            if (acyl.length === 1 && subs.length <= 2 && (subs.length === 1 || (!acyl[0].compound && !acyl[0].locant))) {
                const rest = subs.filter(s => s !== acyl[0]);
                if (!rest.length) return { text: acyl[0].amido!, compound: acyl[0].compound, locant: acyl[0].locant };
                const r = rest[0];
                const br = r.compound || r.locant;
                return { text: "N-" + (br ? wrap(r.text) : r.text) + acyl[0].amido!, compound: true, locant: true };
            }
            if (subs.length === 1 && subs[0].text === "phenyl") return simple("anilino");
            const loc = subs.some(s => s.locant);
            return { text: this.composeList(subs) + "amino", compound: true, locant: loc };
        }
        if (el === "P") {
            if (ord !== 1) fail("phosphorus multiple bond");
            const subs = A.nb.filter(n => n !== from).map(x => this.sub(x, att));
            if (!subs.length) return simple("phosphanyl");
            return { text: this.composeList(subs) + "phosphanyl", compound: true, locant: subs.some(s => s.locant) };
        }
        if (el === "Si" || el === "Sn") {
            const others = A.nb.filter(n => n !== from);
            const subs = others.map(x => this.sub(x, att));
            if (subs.length !== 3) fail(el === "Si" ? "silyl" : "stannyl");
            return { text: this.composeList(subs) + (el === "Si" ? "silyl" : "stannyl"), compound: true, locant: subs.some(s => s.locant) };
        }
        if (el === "C" && !this.inRing(att)) {
            if (this.nitrileC.has(att)) return simple("cyano");
            const oxo = this.oxoOf(att);
            if (oxo >= 0) {
                const others = A.nb.filter(n => n !== from && n !== oxo);
                const het = others.filter(n => this.el(n) !== "C" && !this.inRing(n));
                if (!others.length) return { ...simple("formyl"), acyl: true, amido: "formamido" };
                if (het.length === 1 && others.length === 1) {
                    const x = het[0], ex = this.el(x);
                    if (ex === "O") {
                        const xo = m.atoms[x].nb.filter(n => n !== att);
                        if (!xo.length) return simple(m.atoms[x].charge === -1 ? "carboxylato" : "carboxy");
                        const r = this.oxyName(this.sub(xo[0], x));
                        const br = r.compound || r.locant;
                        return { text: (br ? wrap(r.text) : r.text) + "carbonyl", compound: true, locant: r.locant };
                    }
                    if (ex === "N") {
                        const ns = m.atoms[x].nb.filter(n => n !== att).map(n => this.sub(n, x));
                        if (!ns.length) return simple("carbamoyl");
                        return { text: this.composeList(ns) + "carbamoyl", compound: true, locant: ns.some(s => s.locant) };
                    }
                    if (HAL[ex]) return { text: HAL[ex] + "carbonyl", compound: true, locant: false };
                    fail("acyl");
                }
                if (others.length === 1) {
                    const y = others[0];
                    if (this.inRing(y)) return this.named(att, from, y, "carbonyl");
                    if (this.chainable(y, { main: false, principal: null, pgroups: [] })) return this.named(att, from, att, "oyl");
                    fail("acyl");
                }
                fail("carbonyl substituent");
            }
            if (!this.chainable(att, { main: false, principal: null, pgroups: [] })) fail("substituent carbon");
            // tert-Butyl, Benzyl
            const nb = A.nb.filter(n => n !== from);
            if (ord === 1 && nb.length === 1 && A.h === 2 && this.inRing(nb[0])) {
                const sys = this.rs.systemOf.get(nb[0])!;
                if (sys.cyclo === 1 && sys.atoms.length === 6 && sys.atoms.every(x => this.el(x) === "C" && m.atoms[x].nb.length === (x === nb[0] ? 3 : 2))
                    && this.ringParent(sys).family === "benzene") return simple("benzyl");
            }
            if (ord === 1 && nb.length === 3 && nb.every(n => this.el(n) === "C" && m.atoms[n].nb.length === 1 && m.atoms[n].h === 3))
                return { text: "tert-butyl", compound: false, locant: false, oxy: "tert-butoxy" };
        }
        return this.named(att, from, att, "yl");
    }

    // Substituent über ein Stammhydrid benennen: freie Valenz an "site"
    private named(att: number, from: number, site: number, kind: FvKind): SubName {
        const ctx: Ctx = { main: false, principal: null, pgroups: [], fv: { att, from, order: this.mol.order(from, att), kind, site } };
        const cands: Cand[] = [];
        const block = kind === "carbonyl" || kind === "sulfonyl" ? att : from;
        if (this.inRing(site)) {
            const sys = this.rs.systemOf.get(site)!;
            const rp = this.ringParent(sys);
            cands.push({ kind: "ring", atoms: rp.atoms, set: rp.set, ring: rp });
            for (const bp of this.biphenylParents(site)) {
                if (bp.atoms.includes(block)) continue;
                cands.push({ kind: "ring", atoms: bp.atoms, set: bp.set, ring: bp });
            }
        } else {
            const ok = (c: number) => this.chainable(c, ctx) || (kind === "oyl" && c === att);
            const t = this.tree(site, ok, block);
            if (kind === "oyl") {
                for (const l of this.leaves(t)) if (l !== att || t.size === 1) cands.push(this.chainCand(this.treePath(att, l, t), "terminal"));
                if (t.size === 1) cands.push(this.chainCand([att], "terminal"));
            } else {
                // Pfade durch "site"
                const branches = this.mol.atoms[site].nb.filter(w => t.has(w));
                const ends: number[][] = branches.map(b => {
                    const sub = this.tree(b, c => t.has(c), site);
                    return this.leaves(new Set([...sub, site])).filter(l => l !== site && sub.has(l));
                });
                cands.push(this.chainCand([site], "terminal"));
                ends.forEach(es => es.forEach(l => cands.push(this.chainCand(this.treePath(site, l, t), "terminal"))));
                for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++)
                    for (const u of ends[i]) for (const v of ends[j]) cands.push(this.chainCand(this.treePath(u, v, t), "terminal"));
            }
        }
        this.depth++;
        this.kFrames.push(new Set());           // Kandidaten, die nicht gewählt werden, sollen keine κ-Atome melden
        let d: Draft | null;
        try {
            d = this.best(cands, ctx);
            if (!d) fail(this.lastError || "substituent");
            d.name();
        } finally { this.depth--; this.kFrames.pop(); }
        const r = d.text!;
        if (!this.kappaHook) return r;
        const inner = (d.subs ?? []).flatMap(s => s.kappaAtoms ?? []);
        const k = this.kappaHook(d.parent!, d.locs!());
        if (!inner.length && !k.text) return r;
        return { ...r, text: k.text ? r.text + "-" + k.text : r.text, locant: r.locant || !!k.text, kappaAtoms: [...inner, ...k.atoms] };
    }
}
