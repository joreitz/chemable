// src/chemistry/iupac/cip.ts
// CIP-Rangfolge (Regel 1a: Ordnungszahl, Sphäre für Sphäre im hierarchischen Digraphen, Duplikat-Atome für
// Mehrfachbindungen und Ringschlüsse) und daraus R/S an Stereozentren (Lage aus Keil/Strichkeil) sowie E/Z an
// Doppelbindungen (Lage in der Zeichnung). Fälle, die erst Regel 3–5 entscheiden (r/s, like/unlike), bleiben ohne Angabe.
import { Mol } from "./graph";

const Z: Record<string, number> = { H: 1, B: 5, C: 6, N: 7, O: 8, F: 9, Si: 14, P: 15, S: 16, Cl: 17, Ge: 32, As: 33, Se: 34, Br: 35, Sn: 50, Te: 52, I: 53 };

interface Node { atom: number; z: number; dup: boolean; parent: Node | null; kids?: Node[] }

class Digraph {
    nodes = 0;
    overflow = false;
    constructor(private mol: Mol) {}
    make(atom: number, dup: boolean, parent: Node | null): Node {
        this.nodes++;
        if (this.nodes > 60000) this.overflow = true;
        return { atom, z: atom < 0 ? 1 : Z[this.mol.atoms[atom].el] ?? 0, dup, parent };
    }
    private onPath(n: Node, atom: number): boolean {
        for (let p: Node | null = n; p; p = p.parent) if (p.atom === atom) return true;
        return false;
    }
    kids(n: Node): Node[] {
        if (n.kids) return n.kids;
        const out: Node[] = [];
        if (!n.dup && n.atom >= 0 && !this.overflow) {
            const a = this.mol.atoms[n.atom];
            const pa = n.parent?.atom ?? -2;
            for (const w of a.nb) {
                const o = this.mol.order(n.atom, w);
                if (w !== pa) out.push(this.make(w, this.onPath(n, w), n));
                for (let k = 1; k < o; k++) out.push(this.make(w, true, n));
            }
            for (let k = 0; k < a.h; k++) out.push(this.make(-1, false, n));
        }
        n.kids = out;
        out.sort((p, q) => this.cmp(q, p));
        return out;
    }
    // > 0: p hat höheren Rang als q
    cmp(p: Node, q: Node): number {
        if (p.z !== q.z) return p.z - q.z;
        let fa: Node[] = [p], fb: Node[] = [q];
        for (let d = 0; d < 80 && !this.overflow; d++) {
            const sa = fa.map(n => this.kids(n)), sb = fb.map(n => this.kids(n));
            const L = Math.max(sa.length, sb.length);
            for (let i = 0; i < L; i++) {
                const x = sa[i] ?? [], y = sb[i] ?? [];
                const M = Math.max(x.length, y.length);
                for (let j = 0; j < M; j++) {
                    const zx = x[j]?.z ?? 0, zy = y[j]?.z ?? 0;
                    if (zx !== zy) return zx - zy;
                }
            }
            fa = sa.flat(); fb = sb.flat();
            if (!fa.length && !fb.length) return 0;
        }
        return 0;
    }
}

// Rangfolge der Substituenten von "center" (ohne "exclude"); null bei Gleichstand
function ranked(mol: Mol, center: number, exclude: number[]): { atom: number; node: Node }[] | null {
    const g = new Digraph(mol);
    const root = g.make(center, false, null);
    const subs: { atom: number; node: Node }[] = [];
    for (const w of mol.atoms[center].nb) if (!exclude.includes(w)) subs.push({ atom: w, node: g.make(w, false, root) });
    for (let k = 0; k < mol.atoms[center].h; k++) subs.push({ atom: -1, node: g.make(-1, false, root) });
    subs.sort((p, q) => g.cmp(q.node, p.node));
    for (let i = 1; i < subs.length; i++) if (g.cmp(subs[i - 1].node, subs[i].node) === 0) return null;
    return g.overflow ? null : subs;
}

export interface StereoResult {
    centers: Map<number, "R" | "S">;     // Atomindex -> R/S
    bonds: Map<number, "E" | "Z">;       // Bindungsindex -> E/Z
}

function smallestRing(mol: Mol, a: number, b: number, limit: number): number {
    // kürzester Weg a -> b ohne die direkte Bindung (+1 = Ringgröße), Infinity wenn keiner
    const dist = new Map<number, number>([[a, 0]]);
    const q = [a];
    while (q.length) {
        const v = q.shift()!;
        const d = dist.get(v)!;
        if (d >= limit) break;
        for (const w of mol.atoms[v].nb) {
            if (v === a && w === b) continue;
            if (dist.has(w)) continue;
            dist.set(w, d + 1);
            if (w === b) return d + 2;
            q.push(w);
        }
    }
    return Infinity;
}

export function perceiveStereo(mol: Mol): StereoResult {
    const centers = new Map<number, "R" | "S">();
    const bonds = new Map<number, "E" | "Z">();
    // --- Stereozentren: Keil/Strichkeil mit dem schmalen Ende am Atom, oder ein gezeichnetes H mit Keil
    for (let c = 0; c < mol.atoms.length; c++) {
        const A = mol.atoms[c];
        const wedged = mol.bonds.some(b => b.from === c && b.z !== 0) || A.hpos.some(h => h.z !== 0);
        if (!wedged || !["C", "Si"].includes(A.el) || A.charge) continue;
        if (A.nb.some(w => mol.order(c, w) !== 1) || A.nb.length + A.h !== 4 || A.h > 1) continue;
        const subs = ranked(mol, c, []);
        if (!subs) continue;
        const vec = (atom: number, hIndex: number): [number, number, number] | null => {
            if (atom >= 0) {
                const B = mol.atoms[atom], b = mol.bond(c, atom)!;
                const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy) || 1;
                return [dx / l, dy / l, b.from === c ? b.z : 0];
            }
            const hp = A.hpos[hIndex];
            if (!hp) return null;
            const dx = hp.x - A.x, dy = hp.y - A.y, l = Math.hypot(dx, dy) || 1;
            return [dx / l, dy / l, hp.z];
        };
        let hi = 0;
        const vs: ([number, number, number] | null)[] = subs.map(s => s.atom >= 0 ? vec(s.atom, -1) : vec(-1, hi++));
        const missing = vs.filter(v => !v).length;
        if (missing > 1) continue;
        if (missing === 1) {
            // implizites H: gegenüber der Summe der anderen drei
            const known = vs.filter((v): v is [number, number, number] => !!v);
            const s = known.reduce((p, v) => [p[0] + v[0], p[1] + v[1], p[2] + v[2]] as [number, number, number], [0, 0, 0]);
            if (Math.hypot(s[0], s[1], s[2]) < 1e-3) continue;
            vs[vs.indexOf(null)] = [-s[0], -s[1], -s[2]];
        }
        const [p1, p2, p3, p4] = vs as [number, number, number][];
        const u = [p1[0] - p4[0], p1[1] - p4[1], p1[2] - p4[2]];
        const v = [p2[0] - p4[0], p2[1] - p4[1], p2[2] - p4[2]];
        const w = [p3[0] - p4[0], p3[1] - p4[1], p3[2] - p4[2]];
        const det = u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
        if (Math.abs(det) < 1e-3) continue;
        centers.set(c, det < 0 ? "R" : "S");
    }
    // --- Doppelbindungen (nicht in Ringen unter 8 Atomen)
    mol.bonds.forEach((b, bi) => {
        if (b.order !== 2) return;
        const ends = [b.a, b.b];
        if (ends.some(e => !["C", "N"].includes(mol.atoms[e].el))) return;
        if (smallestRing(mol, b.a, b.b, 8) < 8) return;
        const top: number[] = [];
        for (const e of ends) {
            const other = e === b.a ? b.b : b.a;
            const E = mol.atoms[e];
            if (E.nb.some(w => w !== other && mol.order(e, w) !== 1)) return;     // Kumulene
            const heavy = E.nb.filter(w => w !== other);
            if (!heavy.length) return;
            if (heavy.length === 1) { top.push(heavy[0]); continue; }
            if (heavy.length !== 2) return;
            const r = ranked(mol, e, [other]);
            if (!r) return;
            top.push(r[0].atom);
        }
        const A = mol.atoms[b.a], B = mol.atoms[b.b], SA = mol.atoms[top[0]], SB = mol.atoms[top[1]];
        const ax = B.x - A.x, ay = B.y - A.y;
        const sa = ax * (SA.y - A.y) - ay * (SA.x - A.x);
        const sb = ax * (SB.y - B.y) - ay * (SB.x - B.x);
        const L = Math.hypot(ax, ay) || 1;
        if (Math.abs(sa) / L < 0.05 * L || Math.abs(sb) / L < 0.05 * L) return;     // gerade gezeichnet: unbestimmt
        bonds.set(bi, (sa > 0) === (sb > 0) ? "Z" : "E");
    });
    return { centers, bonds };
}
