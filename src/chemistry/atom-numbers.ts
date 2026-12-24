// src/chemistry/atom-numbers.ts
// Atomnummern (kleine Zahlen an den C-Atomen). Die Nummer hängt am Atom (Atom.num) und bleibt beim
// Weiterzeichnen, Verschieben, Kopieren und Speichern erhalten. Neue C-Atome einer nummerierten Struktur
// bekommen die nächste freie Nummer. Automatisch (autoNumber) oder von Hand: Atome der Reihe nach anklicken.
import { state } from "../state";
import type { Atom, Bond } from "../types";

const isLink = (b: Bond) => b.type !== 4 && b.type !== 7;
export const numberable = (a: Atom) => a.element === "C" && !a.customLabel;

function neighbours(bonds: Bond[]): Map<number, number[]> {
    const adj = new Map<number, number[]>();
    for (const b of bonds) {
        if (!isLink(b)) continue;
        (adj.get(b.id1) ?? adj.set(b.id1, []).get(b.id1)!).push(b.id2);
        (adj.get(b.id2) ?? adj.set(b.id2, []).get(b.id2)!).push(b.id1);
    }
    return adj;
}

// Moleküle (zusammenhängend), die eines der Atome enthalten
export function moleculesOf(ids: Iterable<number>): Atom[][] {
    const atoms = state.getAtoms(), byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    const adj = neighbours(state.getBonds()), seen = new Set<number>(), out: Atom[][] = [];
    for (const start of ids) {
        if (seen.has(start) || !byId.has(start)) continue;
        const comp: Atom[] = [], stack = [start];
        seen.add(start);
        while (stack.length) {
            const id = stack.pop()!; comp.push(byId.get(id)!);
            for (const n of adj.get(id) ?? []) if (!seen.has(n)) { seen.add(n); stack.push(n); }
        }
        out.push(comp);
    }
    return out;
}

// Automatisch nummerieren: zuerst die Ringsysteme, jeweils entlang des längsten Wegs durch ihre C-Atome
// (Beginn am C mit Heteroatom, dann am substituierten C), danach die Seitenketten in Breitensuche ab den
// schon nummerierten Atomen, zuletzt freie Ketten (z. B. das Ethyl eines Esters) entlang der längsten Kette
export function autoNumber(mol: Atom[]) {
    const adj = neighbours(state.getBonds());
    const byId = new Map(mol.map(a => [a.id, a] as [number, Atom]));
    const nb = (id: number) => (adj.get(id) ?? []).filter(n => byId.has(n));
    mol.forEach(a => { delete a.num; });
    const carbons = new Set(mol.filter(numberable).map(a => a.id));
    if (!carbons.size) return;
    const ring = ringAtoms(mol.map(a => a.id), nb);
    const hetero = (id: number) => nb(id).some(n => { const e = byId.get(n)!.element; return e !== "C" && e !== "H"; });
    const order: number[] = [], done = new Set<number>();
    const take = (ids: number[]) => ids.forEach(id => { if (!done.has(id)) { done.add(id); order.push(id); } });
    // Zusammenhangskomponenten innerhalb einer Atommenge
    const parts = (set: Set<number>) => {
        const seen = new Set<number>(), out: number[][] = [];
        for (const s0 of set) {
            if (seen.has(s0)) continue;
            const comp: number[] = [], st = [s0]; seen.add(s0);
            while (st.length) { const id = st.pop()!; comp.push(id); for (const n of nb(id)) if (set.has(n) && !seen.has(n)) { seen.add(n); st.push(n); } }
            out.push(comp);
        }
        return out.sort((a, b) => b.length - a.length);
    };
    const bfsFromDone = () => {
        for (let k = 0; k < order.length; k++)
            for (const n of nb(order[k])) if (carbons.has(n) && !done.has(n)) { done.add(n); order.push(n); }
    };
    // 1. Ringsysteme
    for (const comp of parts(new Set([...carbons].filter(id => ring.has(id))))) {
        if (done.has(comp[0])) continue;
        const set = new Set(comp);
        take(longestPath(set, nb, hetero));
        // übrige Ringatome (Brücken) in Breitensuche innerhalb des Ringsystems
        for (let k = 0; k < order.length; k++) for (const n of nb(order[k])) if (set.has(n) && !done.has(n)) { done.add(n); order.push(n); }
    }
    // 2. Seitenketten
    bfsFromDone();
    // 3. Freie Ketten
    for (const comp of parts(new Set([...carbons].filter(id => !done.has(id))))) {
        take(longestPath(new Set(comp), nb, hetero));
        bfsFromDone();
    }
    order.forEach((id, i) => { byId.get(id)!.num = i + 1; });
}

// Ringatome = Atome an Bindungen, die keine Brücken sind (Tarjan)
function ringAtoms(ids: number[], nb: (id: number) => number[]): Set<number> {
    const disc = new Map<number, number>(), low = new Map<number, number>(), out = new Set<number>();
    let t = 0;
    const bridges = new Set<string>();
    const dfs = (u: number, parent: number) => {
        disc.set(u, t); low.set(u, t); t++;
        for (const v of nb(u)) {
            if (v === parent) continue;
            if (disc.has(v)) low.set(u, Math.min(low.get(u)!, disc.get(v)!));
            else { dfs(v, u); low.set(u, Math.min(low.get(u)!, low.get(v)!)); if (low.get(v)! > disc.get(u)!) bridges.add(`${u},${v}`).add(`${v},${u}`); }
        }
    };
    for (const id of ids) if (!disc.has(id)) dfs(id, -1);
    for (const u of ids) for (const v of nb(u)) if (!bridges.has(`${u},${v}`)) { out.add(u); out.add(v); }
    return out;
}

// Längster einfacher Weg in einer Atommenge (Tiefensuche mit Budget, sonst zweimal Breitensuche).
// Gleich lang: Heteroatom-tragende C früher, dann substituierte C früher
function longestPath(set: Set<number>, nb: (id: number) => number[], hetero: (id: number) => boolean): number[] {
    const inSet = (id: number) => nb(id).filter(n => set.has(n));
    const subst = (id: number) => nb(id).length > inSet(id).length;
    const key = (p: number[]) => [p.length, ...p.map((id, i) => hetero(id) ? -i : -1e6), ...p.map((id, i) => subst(id) ? -i : -1e6)];
    const better = (a: number[], b: number[] | null) => {
        if (!b) return true;
        const ka = key(a), kb = key(b);
        for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
            const x = ka[i] ?? -Infinity, y = kb[i] ?? -Infinity;
            if (x !== y) return x > y;
        }
        return false;
    };
    let best: number[] | null = null, budget = 200000;
    const path: number[] = [], on = new Set<number>();
    const ends = [...set].filter(id => inSet(id).length <= 1);
    const starts = ends.length ? ends : [...set];
    const dfs = (u: number) => {
        if (--budget < 0) return;
        path.push(u); on.add(u);
        let ext = false;
        for (const v of inSet(u)) if (!on.has(v)) { ext = true; dfs(v); }
        if (!ext && better(path, best)) best = [...path];
        path.pop(); on.delete(u);
    };
    for (const s0 of starts) dfs(s0);
    if (budget >= 0 && best) return best;
    // Ausweichweg für große Gerüste
    const bfs = (from: number) => {
        const prev = new Map<number, number>([[from, -1]]), q = [from];
        let last = from;
        while (q.length) { const id = q.shift()!; last = id; for (const n of inSet(id)) if (!prev.has(n)) { prev.set(n, id); q.push(n); } }
        return { last, prev };
    };
    const a = bfs([...set][0]).last, { last: b, prev } = bfs(a);
    const p: number[] = [];
    for (let id = b; id !== -1; id = prev.get(id)!) p.push(id);
    return better([...p].reverse(), p) ? p.reverse() : p;
}

export function clearNumbers(mol: Atom[]) { mol.forEach(a => { delete a.num; }); }

// Neue C-Atome in nummerierten Molekülen: nächste freie Nummer (nach Atom-ID, also Zeichenreihenfolge)
export function extendNumbering(): boolean {
    const atoms = state.getAtoms();
    if (!atoms.some(a => a.num != null)) return false;
    let changed = false;
    for (const mol of moleculesOf(atoms.filter(a => a.num != null).map(a => a.id))) {
        let max = Math.max(...mol.map(a => a.num ?? 0));
        for (const a of mol.filter(q => q.num == null && numberable(q)).sort((p, q) => p.id - q.id)) { a.num = ++max; changed = true; }
        // Kein C mehr (z. B. zu O geändert): Nummer weg
        for (const a of mol) if (a.num != null && !numberable(a)) { delete a.num; changed = true; }
    }
    return changed;
}

// Lage der Zahlen: in der Mitte der größten Lücke zwischen den Bindungen (bei Endatomen gegenüber der Bindung)
export interface NumberLabel { x: number; y: number; text: string }
export function atomNumberLabels(atoms: Atom[], bonds: Bond[], fontSize: number): NumberLabel[] {
    const numbered = atoms.filter(a => a.num != null);
    if (!numbered.length) return [];
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    const adj = neighbours(bonds);
    const d = fontSize * 0.6;
    return numbered.map(a => {
        const angs = (adj.get(a.id) ?? []).map(n => byId.get(n)).filter((q): q is Atom => !!q)
            .map(q => Math.atan2(q.y - a.y, q.x - a.x)).sort((p, q) => p - q);
        let dir = Math.PI / 2;                       // ohne Bindung: darunter
        if (angs.length === 1) dir = angs[0] + Math.PI;
        else if (angs.length > 1) {
            let gap = -1;
            angs.forEach((t, i) => {
                const next = i + 1 < angs.length ? angs[i + 1] : angs[0] + 2 * Math.PI;
                // gleich große Lücken: die untere bevorzugen
                const g = next - t, mid = (t + next) / 2;
                if (g > gap + 0.05 || (Math.abs(g - gap) <= 0.05 && Math.sin(mid) > Math.sin(dir))) { gap = g; dir = mid; }
            });
        }
        return { x: a.x + Math.cos(dir) * d, y: a.y + Math.sin(dir) * d, text: String(a.num) };
    });
}

// --- Von Hand: Atome der Reihe nach anklicken ---
// Angeklickte Atome bekommen 1, 2, 3 …, die übrigen folgen in ihrer bisherigen Reihenfolge (nach jedem Klick neu)
let manual: { mol: Set<number>; clicked: number[]; orig: Map<number, number> } | null = null;
let onManualChange: (active: boolean) => void = () => {};
export const renumbering = () => manual !== null;
export function setRenumberListener(fn: (active: boolean) => void) { onManualChange = fn; }

function applyManual() {
    if (!manual) return;
    const m = manual;
    const atoms = state.getAtoms().filter(a => m.mol.has(a.id) && numberable(a));
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    m.clicked.forEach((id, i) => { const a = byId.get(id); if (a) a.num = i + 1; });
    let n = m.clicked.length;
    atoms.filter(a => !m.clicked.includes(a.id))
         .sort((p, q) => (m.orig.get(p.id) ?? 1e9) - (m.orig.get(q.id) ?? 1e9) || p.id - q.id)
         .forEach(a => { a.num = ++n; });
}

export function startRenumber(mol: Atom[]) {
    state.saveState();
    // Noch ohne Nummern: erst automatisch, damit die nicht angeklickten Atome sinnvoll folgen
    if (!mol.some(a => a.num != null)) autoNumber(mol);
    manual = { mol: new Set(mol.map(a => a.id)), clicked: [], orig: new Map(mol.filter(a => a.num != null).map(a => [a.id, a.num!] as [number, number])) };
    applyManual();
    onManualChange(true);
}
// Klick auf ein Atom während des Umnummerierens (null = daneben). Das zuletzt angeklickte noch einmal: zurücknehmen
export function renumberClick(atom: Atom | null) {
    if (!manual || !atom || !manual.mol.has(atom.id) || !numberable(atom)) return;
    const c = manual.clicked;
    if (c[c.length - 1] === atom.id) c.pop();
    else if (!c.includes(atom.id)) c.push(atom.id);
    applyManual();
    if (c.length >= state.getAtoms().filter(a => manual!.mol.has(a.id) && numberable(a)).length) finishRenumber();
}
export function finishRenumber() {
    if (!manual) return;
    applyManual();
    manual = null;
    onManualChange(false);
}
