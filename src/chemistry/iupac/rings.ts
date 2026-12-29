// src/chemistry/iupac/rings.ts
// Ringbindungen (alle Bindungen, die nicht Brücken im Graphen sind), Ringsysteme (über Ringbindungen verbundene Atome)
// und Hilfen: Zyklomatische Zahl, Spiro-/Brückenkopfatome, perfekte Paarung (Kekulé-Struktur, für "mancude"/Hydro).
import { Mol } from "./graph";

export interface RingSystem {
    atoms: number[];                 // Indizes, aufsteigend
    set: Set<number>;
    bonds: [number, number][];       // Ringbindungen im System
    cyclo: number;                   // Anzahl der Ringe (Bindungen − Atome + 1)
    adj: Map<number, number[]>;      // Nachbarn innerhalb des Systems (nur Ringbindungen)
}

export function ringSystems(mol: Mol): { systems: RingSystem[]; ringBond: (a: number, b: number) => boolean; systemOf: Map<number, RingSystem> } {
    const n = mol.atoms.length;
    const disc = new Array(n).fill(-1), low = new Array(n).fill(0);
    const bridges = new Set<string>();
    const key = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;
    let t = 0;
    // iterative Tarjan (Brücken)
    for (let s = 0; s < n; s++) {
        if (disc[s] >= 0) continue;
        const stack: { v: number; p: number; i: number }[] = [{ v: s, p: -1, i: 0 }];
        disc[s] = low[s] = t++;
        while (stack.length) {
            const top = stack[stack.length - 1];
            const nbs = mol.atoms[top.v].nb;
            if (top.i < nbs.length) {
                const w = nbs[top.i++];
                if (w === top.p) continue;
                if (disc[w] < 0) { disc[w] = low[w] = t++; stack.push({ v: w, p: top.v, i: 0 }); }
                else low[top.v] = Math.min(low[top.v], disc[w]);
            } else {
                stack.pop();
                if (stack.length) {
                    const par = stack[stack.length - 1].v;
                    low[par] = Math.min(low[par], low[top.v]);
                    if (low[top.v] > disc[par]) bridges.add(key(par, top.v));
                }
            }
        }
    }
    const ringBond = (a: number, b: number) => mol.order(a, b) > 0 && !bridges.has(key(a, b));
    const systemOf = new Map<number, RingSystem>();
    const systems: RingSystem[] = [];
    const seen = new Set<number>();
    for (let s = 0; s < n; s++) {
        if (seen.has(s) || !mol.atoms[s].nb.some(w => ringBond(s, w))) continue;
        const comp: number[] = [], st = [s]; seen.add(s);
        while (st.length) {
            const v = st.pop()!; comp.push(v);
            for (const w of mol.atoms[v].nb) if (ringBond(v, w) && !seen.has(w)) { seen.add(w); st.push(w); }
        }
        comp.sort((p, q) => p - q);
        const set = new Set(comp);
        const adj = new Map<number, number[]>(comp.map(v => [v, mol.atoms[v].nb.filter(w => set.has(w) && ringBond(v, w))]));
        const bonds: [number, number][] = [];
        for (const v of comp) for (const w of adj.get(v)!) if (v < w) bonds.push([v, w]);
        const sys: RingSystem = { atoms: comp, set, bonds, cyclo: bonds.length - comp.length + 1, adj };
        systems.push(sys);
        for (const v of comp) systemOf.set(v, sys);
    }
    return { systems, ringBond, systemOf };
}

// Monocyclus: Atome in Ringreihenfolge (beginnend beim kleinsten Index)
export function ringOrder(sys: RingSystem): number[] {
    const out = [sys.atoms[0]];
    let prev = -1, cur = sys.atoms[0];
    while (out.length < sys.atoms.length) {
        const next = sys.adj.get(cur)!.find(w => w !== prev && (out.length < 2 || w !== out[out.length - 2]))!;
        if (next === undefined || next === out[0]) break;
        out.push(next); prev = cur; cur = next;
    }
    return out;
}

// Gibt es eine perfekte Paarung der Atome "nodes" über die Kanten "adj"? (kleine Systeme: Rückverfolgung)
export function hasPerfectMatching(nodes: number[], adj: (v: number) => number[]): boolean {
    const free = new Set(nodes);
    const go = (): boolean => {
        if (!free.size) return true;
        let v = -1;
        for (const x of free) { v = x; break; }
        free.delete(v);
        for (const w of adj(v)) {
            if (!free.has(w)) continue;
            free.delete(w);
            if (go()) { free.add(w); free.add(v); return true; }
            free.add(w);
        }
        free.add(v);
        return false;
    };
    if (nodes.length % 2) return false;
    return go();
}

// Größte Paarung (Anzahl der Paare) – für die "mancude"-Form eines Ringsystems
export function maxMatching(nodes: number[], adj: (v: number) => number[]): number {
    let best = 0;
    const free = new Set(nodes);
    const list = [...nodes];
    const go = (i: number, pairs: number) => {
        if (pairs + Math.floor((list.length - i) / 2) <= best) return;
        while (i < list.length && !free.has(list[i])) i++;
        if (i >= list.length) { best = Math.max(best, pairs); return; }
        const v = list[i];
        free.delete(v);
        for (const w of adj(v)) if (free.has(w)) { free.delete(w); go(i + 1, pairs + 1); free.add(w); }
        go(i + 1, pairs);
        free.add(v);
    };
    go(0, 0);
    return best;
}
