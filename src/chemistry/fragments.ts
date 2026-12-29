// src/chemistry/fragments.ts
// Bindungen rechnerisch brechen: Summenformel, Molmasse und exakte Masse jedes Bruchstücks.
// Die Zeichnung bleibt unverändert, die Schnitte leben nur im Fragment-Werkzeug (ui/fragment-tool.ts).
//
// Wie die freie Valenz behandelt wird, entscheidet der Modus. Das ist der Punkt, an dem sich die Masse
// ändert: Ohne Radikal oder Ladung füllt die Zeichnung die freie Stelle stillschweigend mit Wasserstoff.
//   radical  – homolytisch: beide Seiten bekommen ein Radikal, die Massen summieren sich zum Ausgangsstoff
//   ionic    – heterolytisch: die elektronegativere Seite behält das Elektronenpaar (Anion), die andere wird Kation
//   hydrogen – beide Seiten werden mit H abgesättigt, also zwei neutrale Moleküle
import { Atom, Bond } from "../types";
import { formulaOf } from "./formula";
import { getImplicitHydrogens } from "../chemistry";
import { radicalCount } from "./electrons";
import { monoMass, ELECTRON } from "../analytics/mass";

export type CutMode = "radical" | "ionic" | "hydrogen";

export interface Fragment {
    atomIds: number[];
    formula: string;              // mit Ladung und Radikalpunkten
    mw: number | null;            // g/mol
    exact: number | null;         // monoisotopisch, bei Ionen abzüglich Elektronenmasse
    minX: number; minY: number; maxX: number; maxY: number;
}

export const cutKey = (id1: number, id2: number) => id1 < id2 ? `${id1}|${id2}` : `${id2}|${id1}`;
export const bondKey = (b: Bond) => cutKey(b.id1, b.id2);

// Typ 4 ist ein Reaktionspfeil und verbindet nichts, Typ 7 nur ein Anknüpfungspunkt: beide nicht schneidbar.
export const canCut = (b: Bond) => b.type !== 4 && b.type !== 7;

const isChem = (a: Atom) => a.element !== "TEXT" && a.element !== "DUMMY";
const isLink = (b: Bond) => b.type !== 4;

// Pauling-Elektronegativität: bestimmt beim heterolytischen Bruch, welche Seite das Elektronenpaar behält.
const EN: Record<string, number> = {
    H: 2.20, Li: 0.98, Be: 1.57, B: 2.04, C: 2.55, N: 3.04, O: 3.44, F: 3.98,
    Na: 0.93, Mg: 1.31, Al: 1.61, Si: 1.90, P: 2.19, S: 2.58, Cl: 3.16,
    K: 0.82, Ca: 1.00, Ti: 1.54, Cr: 1.66, Mn: 1.55, Fe: 1.83, Co: 1.88, Ni: 1.91, Cu: 1.90, Zn: 1.65,
    Ga: 1.81, Ge: 2.01, As: 2.18, Se: 2.55, Br: 2.96, Rb: 0.82, Sr: 0.95, Zr: 1.33, Mo: 2.16,
    Ru: 2.20, Rh: 2.28, Pd: 2.20, Ag: 1.93, Cd: 1.69, In: 1.78, Sn: 1.96, Sb: 2.05, Te: 2.10, I: 2.66,
    Cs: 0.79, Ba: 0.89, W: 2.36, Re: 1.90, Os: 2.20, Ir: 2.20, Pt: 2.28, Au: 2.54, Hg: 2.00, Tl: 1.62, Pb: 2.33, Bi: 2.02,
};
const en = (el: string) => EN[el] ?? 2.0;

// Elektronenpaare, die der Bruch verteilt. Eine Koordinationsbindung (8) gibt keine ab: Das Donoratom
// nimmt sein Paar zurück, beide Teile bleiben so geladen, wie sie gezeichnet sind.
const cutOrder = (b: Bond) => b.type === 8 ? 0 : b.type === 2 ? 2 : b.type === 3 ? 3 : 1;

const dots = (n: number) => n <= 0 ? "" : n <= 3 ? "•".repeat(n) : ` ${n}•`;

export function fragmentsOfCuts(atoms: Atom[], bonds: Bond[], cuts: Set<string>, mode: CutMode, flip: boolean): Fragment[] {
    const chem = atoms.filter(isChem);
    const byId = new Map(chem.map(a => [a.id, a] as [number, Atom]));
    const cutBonds = bonds.filter(b => canCut(b) && cuts.has(bondKey(b)) && byId.has(b.id1) && byId.has(b.id2));
    if (!cutBonds.length) return [];

    // Was an den Enden der geschnittenen Bindungen entsteht: Ladung (dq) und ungepaarte Elektronen (dr)
    const dq = new Map<number, number>(), dr = new Map<number, number>();
    const add = (m: Map<number, number>, id: number, v: number) => m.set(id, (m.get(id) ?? 0) + v);
    for (const b of cutBonds) {
        const n = cutOrder(b);
        if (!n || mode === "hydrogen") continue;              // freie Valenz füllt sich mit Wasserstoff
        if (mode === "radical") { add(dr, b.id1, n); add(dr, b.id2, n); continue; }
        let anion = en(byId.get(b.id1)!.element) >= en(byId.get(b.id2)!.element) ? b.id1 : b.id2;
        if (flip) anion = anion === b.id1 ? b.id2 : b.id1;
        add(dq, anion, -1); add(dq, anion === b.id1 ? b.id2 : b.id1, 1);
        if (n > 1) { add(dr, b.id1, n - 1); add(dr, b.id2, n - 1); }   // Rest einer Mehrfachbindung
    }

    const cutAtoms = new Set<number>();
    for (const b of cutBonds) { cutAtoms.add(b.id1); cutAtoms.add(b.id2); }

    // Radikal und Ion: Es kommt kein Wasserstoff dazu und keiner weg. Die Enden behalten deshalb die
    // Wasserstoffe des ganzen Moleküls, statt sie aus der nun freien Valenz neu abzuleiten.
    const hFix = new Map<number, number>();
    if (mode !== "hydrogen") for (const id of cutAtoms) hFix.set(id, getImplicitHydrogens(byId.get(id)!, bonds));

    // Zusammenhangskomponenten ohne die geschnittenen Bindungen
    const adj = new Map<number, number[]>(chem.map(a => [a.id, []] as [number, number[]]));
    const kept: Bond[] = [];
    for (const b of bonds) {
        if (!isLink(b) || !byId.has(b.id1) || !byId.has(b.id2) || cuts.has(bondKey(b))) continue;
        adj.get(b.id1)!.push(b.id2); adj.get(b.id2)!.push(b.id1);
        kept.push(b);
    }

    const out: Fragment[] = [], seen = new Set<number>();
    for (const a of chem) {
        if (seen.has(a.id)) continue;
        const ids: number[] = [], stack = [a.id];
        seen.add(a.id);
        while (stack.length) {
            const id = stack.pop()!; ids.push(id);
            for (const n of adj.get(id)!) if (!seen.has(n)) { seen.add(n); stack.push(n); }
        }
        if (!ids.some(id => cutAtoms.has(id))) continue;       // Moleküle ohne Schnitt bleiben unbeschriftet
        const set = new Set(ids);
        const fAtoms = ids.map(id => {
            const src = byId.get(id)!;
            const q = dq.get(id) ?? 0, r = dr.get(id) ?? 0;
            if (!q && !r) return src;
            const c: Atom = { ...src };
            if (q) c.charge = (src.charge ?? 0) + q;
            if (r) c.radical = radicalCount(src) + r;
            return c;
        });
        const fi = formulaOf(fAtoms, kept.filter(b => set.has(b.id1) && set.has(b.id2)), hFix);
        if (!fi.formula) continue;
        let exact = fi.unknown.length ? null : monoMass(fi.counts);
        // Ein Kation hat ein Elektron weniger: m/z liegt um dessen Masse tiefer
        if (exact != null && fi.charge) exact -= fi.charge * ELECTRON;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const id of ids) {
            const p = byId.get(id)!;
            minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
        }
        out.push({
            atomIds: ids,
            // Unlesbares Label: formulaOf hängt es hinter ein " + ", hier steht sonst nichts davor
            formula: fi.formula.replace(/^ \+ /, "") + dots(fAtoms.reduce((s, x) => s + radicalCount(x), 0)),
            mw: fi.mw, exact, minX, minY, maxX, maxY,
        });
    }
    return out;
}
