// src/chemistry/structures.ts
// Strukturregister: Jedes zusammenhängende Molekül der Zeichnung ist eine "Struktur" mit stabiler ID.
// Die ID hängt an den Atomen (Atom.mol) und überlebt Weiterzeichnen, Verschieben, Undo und Speichern.
// Gelöschte Strukturen bleiben mit Name + Schnappschuss im Register ("Not in drawing"), damit spätere
// Ansatztabellen auf einen sich ändernden Strukturpool verweisen können und nichts verloren geht.
import { state } from "../state";
import { Atom, Bond } from "../types";
import { formulaOf } from "./formula";
import { generateSmiles } from "../smiles";

export interface StructureRecord {
    id: string;
    name: string;
    formula: string;
    mw: number | null;
    smiles?: string;
    created: number;
    snapshot?: { atoms: Atom[]; bonds: Bond[] };   // Koordinaten relativ zur linken oberen Ecke
}
export interface LiveStructure { id: string; atomIds: number[]; minX: number; minY: number; maxX: number; maxY: number }

let records = new Map<string, StructureRecord>();
let live: LiveStructure[] = [];
const sigs = new Map<string, string>();
let counter = 1;
const listeners: (() => void)[] = [];
const editListeners: (() => void)[] = [];      // nur echte Änderungen durch den Nutzer (Namen), nicht Neuberechnung
export function onStructuresEdited(fn: () => void) { editListeners.push(fn); }
const renameListeners: ((id: string, name: string) => void)[] = [];
export function onStructureRenamed(fn: (id: string, name: string) => void) { renameListeners.push(fn); }
const edited = () => editListeners.forEach(fn => fn());

export const getRecords = () => records;
export const getLive = () => live;
export const isLive = (id: string) => live.some(s => s.id === id);
export function onStructuresChanged(fn: () => void) { listeners.push(fn); }
const notify = () => listeners.forEach(fn => fn());

const isChem = (a: Atom) => a.element !== "TEXT" && a.element !== "DUMMY";
const isLink = (b: Bond) => b.type !== 4;     // Typ 4 = Reaktionspfeil, verbindet keine Moleküle

function newId(): string {
    while (records.has(`S${counter}`)) counter++;
    return `S${counter++}`;
}

// Zusammenhangskomponenten bestimmen, IDs zuordnen, Formel/Masse/Schnappschuss bei Änderung aktualisieren.
// Wird bei jedem Rendern aufgerufen; meldet Änderungen an die Listener.
export function syncStructures(): boolean {
    const atoms = state.getAtoms(), bonds = state.getBonds();
    const chem = atoms.filter(isChem);
    const byId = new Map(chem.map(a => [a.id, a] as [number, Atom]));
    const adj = new Map<number, number[]>(chem.map(a => [a.id, []] as [number, number[]]));
    for (const b of bonds) if (isLink(b) && byId.has(b.id1) && byId.has(b.id2)) { adj.get(b.id1)!.push(b.id2); adj.get(b.id2)!.push(b.id1); }

    const comps: Atom[][] = [], seen = new Set<number>();
    for (const a of chem) {
        if (seen.has(a.id)) continue;
        const comp: Atom[] = [], stack = [a.id]; seen.add(a.id);
        while (stack.length) {
            const id = stack.pop()!; comp.push(byId.get(id)!);
            for (const n of adj.get(id)!) if (!seen.has(n)) { seen.add(n); stack.push(n); }
        }
        comps.push(comp);
    }

    // Größere Teile zuerst: Bei Spaltung behält der größere Teil ID und Namen, bei Kopien das Original
    const claimed = new Set<string>();
    const order = comps.map((c, i) => i).sort((i, j) => comps[j].length - comps[i].length || i - j);
    const ids: string[] = [];
    for (const i of order) {
        const tally = new Map<string, number>();
        comps[i].forEach(a => { if (a.mol) tally.set(a.mol, (tally.get(a.mol) ?? 0) + 1); });
        const pick = [...tally.entries()].sort((x, y) => y[1] - x[1]).map(x => x[0]).find(id => !claimed.has(id));
        if (pick) { claimed.add(pick); ids[i] = pick; }
    }
    // Neue Strukturen in Zeichnungsreihenfolge nummerieren (stabil, bei CDXML = Reihenfolge im Schema)
    comps.forEach((comp, i) => {
        if (!ids[i]) ids[i] = newId();
        comp.forEach(a => { a.mol = ids[i]; });
    });

    let changed = false;
    const nextLive: LiveStructure[] = [];
    comps.forEach((comp, i) => {
        const id = ids[i];
        const set = new Set(comp.map(a => a.id));
        const cb = bonds.filter(b => isLink(b) && set.has(b.id1) && set.has(b.id2));
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        comp.forEach(a => { minX = Math.min(minX, a.x); minY = Math.min(minY, a.y); maxX = Math.max(maxX, a.x); maxY = Math.max(maxY, a.y); });
        nextLive.push({ id, atomIds: comp.map(a => a.id), minX, minY, maxX, maxY });

        let rec = records.get(id);
        if (!rec) { rec = { id, name: "", formula: "", mw: null, created: Date.now() }; records.set(id, rec); changed = true; }
        const sig = comp.map(a => `${a.id}:${a.element}:${a.customLabel ?? ""}:${a.charge ?? 0}:${Math.round(a.x)}:${Math.round(a.y)}`).join("|") +
                    "#" + cb.map(b => `${b.id1}-${b.id2}:${b.type}`).join("|");
        if (sigs.get(id) !== sig) {
            sigs.set(id, sig); changed = true;
            const fi = formulaOf(comp, cb);
            rec.formula = fi.formula; rec.mw = fi.mw;
            try { rec.smiles = generateSmiles(comp, cb) || undefined; } catch { rec.smiles = undefined; }
            rec.snapshot = {
                atoms: comp.map(a => ({ ...a, x: a.x - minX, y: a.y - minY })),
                bonds: cb.map(b => ({ ...b })),
            };
        }
    });
    if (nextLive.length !== live.length || nextLive.some((s, k) => s.id !== live[k].id)) changed = true;
    live = nextLive;
    // Unbenannte Strukturen, die verschwunden sind, nicht aufheben (sonst sammelt jeder Zwischenstand sich an)
    for (const r of [...records.values()]) if (!r.name.trim() && !isLive(r.id)) { records.delete(r.id); sigs.delete(r.id); changed = true; }
    if (changed) notify();
    return changed;
}

export function renameStructure(id: string, name: string) {
    const r = records.get(id); if (!r) return;
    r.name = name; notify(); edited();
    renameListeners.forEach(f => f(id, name));
}

export function deleteRecord(id: string) {
    if (isLive(id)) return;           // Strukturen in der Zeichnung werden über die Zeichnung gelöscht
    records.delete(id); sigs.delete(id); notify(); edited();
}

export function selectStructure(id: string): LiveStructure | null {
    const s = live.find(q => q.id === id);
    if (s) state.selectAtoms(s.atomIds);
    return s ?? null;
}

// Gelöschte Struktur wieder in die Zeichnung setzen (behält ID und Namen)
export function insertRecord(id: string, x: number, y: number): boolean {
    const r = records.get(id);
    if (!r?.snapshot || isLive(id)) return false;
    state.saveState();
    const map = new Map<number, number>();
    for (const a of r.snapshot.atoms) {
        const na: Atom = { ...a, id: state.getNextId(), x: a.x + x, y: a.y + y, mol: id };
        map.set(a.id, na.id); state.addAtom(na);
    }
    for (const b of r.snapshot.bonds) {
        const id1 = map.get(b.id1), id2 = map.get(b.id2);
        if (id1 !== undefined && id2 !== undefined) state.addBond({ ...b, id1, id2 });
    }
    state.selectAtoms([...map.values()]);
    return true;
}

// Beschriftungen unter den benannten Strukturen (Weltkoordinaten)
export interface StructureLabel { x: number; y: number; text: string }
export function structureLabels(fontSize: number, onlyAtoms?: Set<number>): StructureLabel[] {
    if (!showNames) return [];
    // Nur ein Label (PPh3, I2 an einem Pfeil) mit gleichem Namen: der Name stünde doppelt da
    const plain = (t: string) => t.replace(/[_^]\((.*?)\)/g, "$1").replace(/[~\u2060\s]/g, "").toLowerCase();
    const sameAsLabel = (s: LiveStructure) => {
        if (s.atomIds.length !== 1) return false;
        const a = state.getAtoms().find(x => x.id === s.atomIds[0]);
        return !!a?.customLabel && plain(a.customLabel) === plain(records.get(s.id)!.name);
    };
    return live.filter(s => records.get(s.id)?.name.trim() && !sameAsLabel(s) && (!onlyAtoms || s.atomIds.every(id => onlyAtoms.has(id))))
        .map(s => ({ x: (s.minX + s.maxX) / 2, y: s.maxY + fontSize * 1.5, text: records.get(s.id)!.name.trim() }));
}

// --- Anzeige-Einstellung ---
const UI_KEY = "chemable-structures";
export let showNames = (() => { try { return JSON.parse(localStorage.getItem(UI_KEY) ?? "{}").showNames ?? true; } catch { return true; } })();
export function setShowNames(v: boolean) {
    showNames = v;
    try { localStorage.setItem(UI_KEY, JSON.stringify({ showNames: v })); } catch { /* ignore */ }
}

// --- Speichern / Laden ---
// Schnappschüsse nur für Strukturen, die nicht in der Zeichnung sind (die übrigen entstehen beim Laden neu)
export function serializeStructures(): StructureRecord[] {
    return [...records.values()].map(r => isLive(r.id) ? { ...r, snapshot: undefined } : r);
}
export function loadStructures(list: StructureRecord[] | undefined) {
    records = new Map((list ?? []).map(r => [r.id, { ...r }] as [string, StructureRecord]));
    sigs.clear(); live = []; counter = 1;
    notify();
}
