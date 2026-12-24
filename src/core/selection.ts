// src/core/selection.ts
// Auswahl aus Atomen und Grafiken (Pfeile, Formen, Orbitale): alles auswählen, ganzes Molekül,
// Lasso, Strg-Ergänzen.
import { state } from "../state";
import { isPointInPolygon } from "../geometry";
import type { Graphic } from "../types";

// An Atome gekoppelte Grafiken (Polyederkanten) folgen ihren Atomen und werden nicht selbst ausgewählt
const selectable = (g: Graphic) => !g.atomRefs;

export function selectAll() {
    state.selectAtoms(state.getAtoms().map(a => a.id));
    state.selectGraphics(state.getGraphics().filter(selectable).map(g => g.id));
}

export function clearAll() {
    state.clearSelection();
    state.clearGraphicSelection();
}

export const hasSelection = () => state.getSelectedAtomIds().size > 0 || state.getSelectedGraphicIds().size > 0;

// Das zusammenhängende Molekül eines Atoms (Reaktionspfeile verbinden nichts)
export function moleculeOf(atomId: number): number[] {
    const adj = new Map<number, number[]>();
    for (const b of state.getBonds()) {
        if (b.type === 4) continue;
        (adj.get(b.id1) ?? adj.set(b.id1, []).get(b.id1)!).push(b.id2);
        (adj.get(b.id2) ?? adj.set(b.id2, []).get(b.id2)!).push(b.id1);
    }
    const seen = new Set([atomId]), stack = [atomId];
    while (stack.length) for (const n of adj.get(stack.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); stack.push(n); }
    return [...seen];
}

// Lasso: Atome mit Mittelpunkt im Polygon, Grafiken mit beiden Endpunkten im Polygon
export function inLasso(poly: { x: number; y: number }[]): { atoms: number[]; graphics: number[] } {
    return {
        atoms: state.getAtoms().filter(a => isPointInPolygon({ x: a.x, y: a.y }, poly)).map(a => a.id),
        graphics: state.getGraphics().filter(g => selectable(g) &&
            isPointInPolygon({ x: g.x1, y: g.y1 }, poly) && isPointInPolygon({ x: g.x2, y: g.y2 }, poly)).map(g => g.id),
    };
}

export function addToSelection(atoms: number[], graphics: number[]) {
    state.addToSelection(atoms);
    state.selectGraphics([...state.getSelectedGraphicIds(), ...graphics]);
}

// Strg+Klick: an- und abwählen. Bei einer Bindung beide Atome gemeinsam.
export function toggleAtoms(ids: number[]) {
    const sel = state.getSelectedAtomIds();
    if (ids.every(id => sel.has(id))) state.selectAtoms([...sel].filter(id => !ids.includes(id)));
    else state.addToSelection(ids);
}
export function toggleGraphic(id: number) {
    const sel = new Set(state.getSelectedGraphicIds());
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    state.selectGraphics([...sel]);
}

// Beim Verschieben der Auswahl mitbewegte Grafiken. Eingerastete Orbitale folgen ihrem Atom von selbst.
export function movableSelectedGraphics(): Graphic[] {
    const sel = state.getSelectedGraphicIds();
    if (!sel.size) return [];
    const atomIds = new Set(state.getAtoms().map(a => a.id));
    return state.getGraphics().filter(g => sel.has(g.id) && selectable(g) && !(g.anchor != null && atomIds.has(g.anchor)));
}
