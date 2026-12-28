// src/chemistry/group-keys.ts
// Gruppen-Tasten über einem Atom (wie die Element-Tasten): P = Ph, T = TMS … oder ein SMILES.
// Syntax wie bei den Element-Tasten: "P=Ph T=TMS 4={C1CCC1}". Ein Wert ist
//  - eine Abkürzung/ein Label, das Chemable deuten kann (Ph, OMe, TMS, eigene Reste): wird als Label gesetzt
//  - sonst (oder in {}) ein SMILES: das erste Atom bindet an das Atom unter der Maus
// Belegte Tasten gehen vor der eingebauten Bedeutung (1/2/3) und vor den Modus-Tasten.
import { state } from "../state";
import { uiState } from "../core/ui-state";
import type { Atom } from "../types";
import { parseLabel } from "./formula";
import { calculateNewAtomPosition } from "../chemistry";
import { generate2DModelPython } from "./rdkit-3d";
import { fragFromMol } from "../io/scheme-builder";

export const DEFAULT_GROUP_KEYS = "P=Ph M=Me E=Et O=OMe A=Ac T=TMS";
export interface GroupKey { kind: "label" | "smiles"; value: string }

export function parseGroupKeys(s: string): Map<string, GroupKey> {
    const m = new Map<string, GroupKey>();
    for (const part of s.split(/\s+/)) {
        const mm = /^(.)=(.+)$/.exec(part.trim());
        if (!mm) continue;
        const v = mm[2].trim();
        const braced = /^\{(.+)\}$/.exec(v);
        if (braced) m.set(mm[1], { kind: "smiles", value: braced[1] });
        else if (/^[A-Z][A-Za-z0-9*]*$/.test(v) && parseLabel(v)) m.set(mm[1], { kind: "label", value: v });
        else m.set(mm[1], { kind: "smiles", value: v });
    }
    return m;
}

const degree = (a: Atom) => state.getBonds().filter(b => b.type !== 4 && (b.id1 === a.id || b.id2 === a.id)).length;

// Label: Endatom (höchstens eine Bindung) wird zur Gruppe, sonst hängt die Gruppe an einer neuen Bindung
function applyLabel(atom: Atom, label: string) {
    state.saveState();
    let target = atom;
    if (degree(atom) >= 2) {
        const pos = calculateNewAtomPosition(atom, state.getBonds(), state.getAtoms(), uiState.currentBondLength);
        target = { id: state.getNextId(), element: "R", x: pos.x, y: pos.y };
        state.addAtom(target);
        state.addBond({ id1: atom.id, id2: target.id, type: 1 });
    }
    target.element = "R";
    target.customLabel = label;
    // Bündig am ersten Atom (O von OMe) und von rechts gespiegelt in Blöcken (TBSO, MeO)
    target.alignFirstLetter = true; target.autoFlip = true;
    delete target.charge; delete target.radical; delete target.lonePairs;
}

// SMILES: RDKit-Layout, erstes Atom an einer neuen Bindung, der Rest zeigt vom Atom weg
async function applySmiles(atom: Atom, smiles: string, render: () => void) {
    let frag;
    try { frag = fragFromMol(await generate2DModelPython(smiles), uiState.currentBondLength, uiState.currentFontSize); }
    catch (e) { alert(`Group key: "${smiles}" is not a valid SMILES.`); return; }
    if (!frag.atoms.length) return;
    const pos = calculateNewAtomPosition(atom, state.getBonds(), state.getAtoms(), uiState.currentBondLength);
    const a0 = frag.atoms[0], rest = frag.atoms.slice(1);
    // Drehen: Schwerpunkt des Rests in Bindungsrichtung
    const want = Math.atan2(pos.y - atom.y, pos.x - atom.x);
    let rot = 0;
    if (rest.length) {
        const cx = rest.reduce((s, a) => s + a.x, 0) / rest.length, cy = rest.reduce((s, a) => s + a.y, 0) / rest.length;
        if (Math.hypot(cx - a0.x, cy - a0.y) > 1e-6) rot = want - Math.atan2(cy - a0.y, cx - a0.x);
    }
    const c = Math.cos(rot), s = Math.sin(rot), ox = a0.x, oy = a0.y;
    for (const a of frag.atoms) {
        const dx = a.x - ox, dy = a.y - oy;
        a.x = pos.x + dx * c - dy * s; a.y = pos.y + dx * s + dy * c;
    }
    state.saveState();
    state.setAtoms([...state.getAtoms(), ...frag.atoms]);
    state.setBonds([...state.getBonds(), ...frag.bonds, { id1: atom.id, id2: a0.id, type: 1 }]);
    render();
}

// true, wenn die Taste belegt ist (die Änderung kann bei SMILES etwas später kommen)
export function applyGroupKey(atom: Atom, g: GroupKey, render: () => void): boolean {
    if (g.kind === "label") { applyLabel(atom, g.value); render(); }
    else void applySmiles(atom, g.value, render);
    return true;
}
