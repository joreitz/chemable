import { uiState } from "./ui-state";
import { state } from "../state";
import { setMode, drawWith, toggleNames } from "../ui/toolbar";
import { copySelection, pasteSelection, cutSelection } from "./clipboard";
import { pendingTemplate, cancelTemplate } from "../chemistry/template-manager";
import { findAtomNearPosition } from "../geometry";
import { openTextEditor } from "../ui/text-editor";
import { deleteSelectedGraphics } from "../graphics/graphics-tool";
import { cycleRadical, toggleLonePair } from "../chemistry/electrons";
import { getBondAtCoords, isAttachStub } from "../geometry";
import { calculateNewAtomPosition, replaceElement } from "../chemistry";
import { deleteSelection } from "../ui/context-menu";
import { cleanUp } from "../chemistry/layout";
import { focusTemplateSearch } from "../ui/template-menu";
import { selectAll } from "./selection";
import { parseGroupKeys, applyGroupKey, DEFAULT_GROUP_KEYS } from "../chemistry/group-keys";
import { px, zoomAt, resetZoom } from "./view";
import { Atom, Bond } from "../types";

// Element-Tasten über einem Atom (wie in ChemDraw). Groß/klein zählt: Shift+C = Cl.
export const DEFAULT_ELEMENT_KEYS = "c=C n=N o=O s=S p=P f=F i=I h=H b=Br C=Cl B=B S=Si";
export function parseElementKeys(s: string): Map<string, string> {
    const m = new Map<string, string>();
    for (const part of s.split(/[\s,;]+/)) {
        const mm = /^(.)=([A-Z][a-z]?)$/.exec(part.trim());
        if (mm) m.set(mm[1], mm[2]);
    }
    return m;
}

const isTypingTarget = (t: EventTarget | null) =>
    t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

// Atom/Bindung unter der Maus (ohne Text, Pfeil-Enden und Platzhalter)
function hovered(): { atom: Atom | null; bond: Bond | null } {
    const atoms = state.getAtoms(), bonds = state.getBonds();
    const a = findAtomNearPosition(uiState.currentMouseX, uiState.currentMouseY, atoms, px(14));
    if (a && a.element !== "TEXT" && a.element !== "DUMMY" && !isAttachStub(a.id, bonds)) return { atom: a, bond: null };
    const b = getBondAtCoords(uiState.currentMouseX, uiState.currentMouseY, bonds, atoms, px(10));
    return { atom: null, bond: b && b.type !== 4 ? b : null };
}

// Nach dem Löschen: unbeschriftete C-Atome ohne Bindung bleiben nicht als "CH4" stehen
function dropLooseCarbons(ids: number[]) {
    const bonds = state.getBonds();
    const loose = new Set(ids.filter(id => !bonds.some(b => b.id1 === id || b.id2 === id)));
    state.setAtoms(state.getAtoms().filter(a => !(loose.has(a.id) && a.element === "C" && !a.customLabel && !a.charge)));
}

// Strichkeil: Q oder G (wie in ChemDraw), solange nichts Eigenes eingestellt ist
const isHashKey = (k: string) => hotkeys.hash ? k === hotkeys.hash : k === "q" || k === "g";

let hotkeys = JSON.parse(localStorage.getItem('chemable-hotkeys') || '{"copy":"c","paste":"v","cut":"x","undo":"z","text":"t","draw":"d","move":"m","erase":"e","select":"l","arrow":"a"}');

export function initHotkeys(canvas: HTMLCanvasElement, render: () => void, performUndo: () => void, performRedo: () => void = () => {}) {

    // Tasten über Atom/Bindung: Elemente, 1/2/3. Gibt true zurück, wenn die Taste etwas getan hat.
    let chain: { origin: number; tip: number; mx: number; my: number } | null = null;
    function hoverKey(k: string): boolean {
        const h = hovered();
        if (!h.atom && !h.bond) return false;
        // Eigene Gruppen-Tasten (Abkürzung oder SMILES) gehen vor Elementen und 1/2/3
        const grp = h.atom ? parseGroupKeys(hotkeys.groups ?? DEFAULT_GROUP_KEYS).get(k) : undefined;
        if (h.atom && grp) return applyGroupKey(h.atom, grp, render);
        const elKeys = parseElementKeys(hotkeys.elements || DEFAULT_ELEMENT_KEYS);
        if (h.atom && elKeys.has(k)) {
            const el = elKeys.get(k)!;
            if (h.atom.element === el && !h.atom.customLabel) return true;
            state.saveState(); replaceElement(h.atom, el); render(); return true;
        }
        // Keil / Strichkeil: Bindung unter der Maus umwandeln (nochmal drücken = Richtung tauschen), am Atom anhängen
        const stereo = k === (hotkeys.wedge || "w") ? 5 : isHashKey(k) ? 6 : 0;
        if (stereo && h.bond) {
            state.saveState();
            if (h.bond.type === stereo) { const t = h.bond.id1; h.bond.id1 = h.bond.id2; h.bond.id2 = t; }
            else { h.bond.type = stereo; delete h.bond.bow; }
            render(); return true;
        }
        if (k === "1" || k === "2" || k === "3" || (stereo && h.atom)) {
            const order = stereo || +k;
            state.saveState();
            if (h.atom) {
                // Neues C mit Einfach-/Doppel-/Dreifachbindung anhängen. Mehrfach drücken, ohne die Maus zu bewegen,
                // verlängert die Kette im Zickzack (Äste: Maus erneut auf das Atom)
                const atoms = state.getAtoms(), bonds = state.getBonds();
                const tip = chain && chain.origin === h.atom.id && chain.mx === uiState.currentMouseX && chain.my === uiState.currentMouseY
                    ? atoms.find(a => a.id === chain!.tip) : undefined;
                const from = stereo ? h.atom : tip ?? h.atom;
                const pos = calculateNewAtomPosition(from, bonds, atoms, uiState.currentBondLength);
                const id = state.getNextId();
                state.addAtom({ id, element: "C", x: pos.x, y: pos.y });
                state.addBond({ id1: from.id, id2: id, type: order });
                chain = stereo ? null : { origin: h.atom.id, tip: id, mx: uiState.currentMouseX, my: uiState.currentMouseY };
            } else if (h.bond) {
                h.bond.type = order;
                if (order !== 1) delete h.bond.bow;
            }
            render(); return true;
        }
        return false;
    }
    
    // --- KEYDOWN LISTENER ---
    document.addEventListener('keydown', (event) => {
        if (isTypingTarget(event.target)) return;

        const key = event.key.toLowerCase();
        const isCtrl = event.ctrlKey || event.metaKey;
        
        if (key === 'escape' && pendingTemplate) {
            cancelTemplate(render);
            return;
        }

        if (key === "delete" || key === "backspace") {
            // Auswahl (Atome und Grafiken) löschen, sonst das Atom bzw. die Bindung unter der Maus
            if (state.getSelectedAtomIds().size) { deleteSelection(); event.preventDefault(); return; }
            if (deleteSelectedGraphics(render)) { event.preventDefault(); return; }
            const h = hovered();
            if (h.atom) {
                const a = h.atom, nb = state.getBonds().filter(b => b.id1 === a.id || b.id2 === a.id).map(b => b.id1 === a.id ? b.id2 : b.id1);
                state.saveState();
                state.setBonds(state.getBonds().filter(b => b.id1 !== a.id && b.id2 !== a.id));
                state.setAtoms(state.getAtoms().filter(x => x.id !== a.id));
                dropLooseCarbons(nb); render(); event.preventDefault(); return;
            }
            if (h.bond) {
                const b = h.bond;
                state.saveState();
                state.setBonds(state.getBonds().filter(x => x !== b));
                dropLooseCarbons([b.id1, b.id2]); render(); event.preventDefault(); return;
            }
        }

        if (isCtrl && key === hotkeys.copy) { copySelection(); event.preventDefault(); }
        else if (isCtrl && key === hotkeys.paste) { pasteSelection(render); event.preventDefault(); }
        else if (isCtrl && key === hotkeys.cut) { cutSelection(render); event.preventDefault(); }
        else if (isCtrl && ((key === "y" && !event.shiftKey) || (key === hotkeys.undo && event.shiftKey))) { performRedo(); event.preventDefault(); }
        else if (isCtrl && key === hotkeys.undo) { performUndo(); event.preventDefault(); }
        else if (isCtrl && event.shiftKey && key === "k") { cleanUp(render); event.preventDefault(); }
        else if (isCtrl && !event.shiftKey && key === "t") { focusTemplateSearch(); event.preventDefault(); }
        else if (isCtrl && !event.shiftKey && key === "i") { toggleNames(); event.preventDefault(); }
        // "/" sucht auch (Strg+T fängt manchmal der Browser oder die VM ab)
        else if (!isCtrl && !event.altKey && event.key === "/") { focusTemplateSearch(); event.preventDefault(); }
        // Zoom der Zeichenfläche (statt Seitenzoom der ganzen Oberfläche): Strg+Plus/Minus/0
        else if (isCtrl && (key === "+" || key === "=" || event.code === "NumpadAdd")) { event.preventDefault(); zoomAt(1.25); render(); }
        else if (isCtrl && (key === "-" || key === "_" || event.code === "NumpadSubtract")) { event.preventDefault(); zoomAt(0.8); render(); }
        else if (isCtrl && (key === "0" || event.code === "Numpad0")) { event.preventDefault(); resetZoom(); render(); }
        // Strg+A: alles auf der Zeichenfläche markieren (nicht den Text der Seite)
        else if (isCtrl && !event.shiftKey && key === "a") {
            event.preventDefault();
            window.getSelection()?.removeAllRanges();
            if (uiState.editMode !== "select") setMode("select");
            selectAll(); render();
        }
        
        else if (!isCtrl) {
            // Über einem Atom oder einer Bindung zuerst die belegten Element-/Gruppen-Tasten, sonst die Werkzeuge
            if (event.key !== hotkeys.text && !event.altKey && hoverKey(event.key)) { event.preventDefault(); }
            else if (key === hotkeys.draw) { uiState.currentBondType = 1; setMode("draw"); }
            else if (key === hotkeys.move) { setMode("move"); }
            else if (key === hotkeys.erase) { setMode("erase"); }
            else if (key === hotkeys.select) { setMode("select"); }
            else if (key === hotkeys.arrow) { setMode("arrow"); }
            else if (event.key === (hotkeys.wedge || "w")) { drawWith(5); }
            else if (isHashKey(event.key)) { drawWith(6); }
            else if (key === hotkeys.text) {
                const atoms = state.getAtoms();
                const hoveredAtom = findAtomNearPosition(uiState.currentMouseX, uiState.currentMouseY, atoms, px(20));
                if (hoveredAtom) {
                    openTextEditor(hoveredAtom, canvas);
                    event.preventDefault();
                } else if (uiState.editMode !== "text") {
                    setMode("text");
                }
            }
        }

        // Ladungen und Radikale
        if (key === ':') {
            // Freies Elektronenpaar an die freieste Stelle; ab 4 Paaren wieder alle weg
            const atoms = state.getAtoms();
            const a = findAtomNearPosition(uiState.currentMouseX, uiState.currentMouseY, atoms, px(20));
            if (a && a.element !== "TEXT") {
                state.saveState();
                if ((a.lonePairs?.length ?? 0) >= 4) a.lonePairs = undefined;
                else toggleLonePair(a, atoms, state.getBonds(), null);
                render();
            }
        }

        if (key === '+' || key === '-' || key === '*') {
            const atoms = state.getAtoms();
            const hoveredAtom = findAtomNearPosition(uiState.currentMouseX, uiState.currentMouseY, atoms, px(20));
            if (hoveredAtom) {
                state.saveState(); 
                if (key === '+') {
                    hoveredAtom.charge = (hoveredAtom.charge || 0) + 1;
                    if (hoveredAtom.charge > 3) hoveredAtom.charge = 3; 
                } else if (key === '-') {
                    hoveredAtom.charge = (hoveredAtom.charge || 0) - 1;
                    if (hoveredAtom.charge < -3) hoveredAtom.charge = -3; 
                } else if (key === '*') {
                    cycleRadical(hoveredAtom);
                }
                render();
            }
        }
    });

    // --- HOTKEY DIALOG LOGIK ---
    const hotkeyDialog = document.getElementById('hotkeys-dialog');
    document.getElementById('btn-hotkeys')?.addEventListener('click', () => {
        (document.getElementById('hk-copy') as HTMLInputElement).value = hotkeys.copy || 'c';
        (document.getElementById('hk-paste') as HTMLInputElement).value = hotkeys.paste || 'v';
        (document.getElementById('hk-cut') as HTMLInputElement).value = hotkeys.cut || 'x';
        (document.getElementById('hk-undo') as HTMLInputElement).value = hotkeys.undo || 'z';
        (document.getElementById('hk-text') as HTMLInputElement).value = hotkeys.text || 't';
        (document.getElementById('hk-elements') as HTMLInputElement).value = hotkeys.elements || DEFAULT_ELEMENT_KEYS;
        (document.getElementById('hk-groups') as HTMLInputElement).value = hotkeys.groups ?? DEFAULT_GROUP_KEYS;
        if (hotkeyDialog) hotkeyDialog.style.display = 'block';
    });

    document.getElementById('hk-btn-close')?.addEventListener('click', () => {
        if (hotkeyDialog) hotkeyDialog.style.display = 'none';
    });

    document.getElementById('hk-btn-save')?.addEventListener('click', () => {
        hotkeys.copy = (document.getElementById('hk-copy') as HTMLInputElement).value.toLowerCase() || 'c';
        hotkeys.paste = (document.getElementById('hk-paste') as HTMLInputElement).value.toLowerCase() || 'v';
        hotkeys.cut = (document.getElementById('hk-cut') as HTMLInputElement).value.toLowerCase() || 'x';
        hotkeys.undo = (document.getElementById('hk-undo') as HTMLInputElement).value.toLowerCase() || 'z';
        hotkeys.text = (document.getElementById('hk-text') as HTMLInputElement).value.toLowerCase() || 't';
        const el = (document.getElementById('hk-elements') as HTMLInputElement).value.trim();
        hotkeys.elements = el && parseElementKeys(el).size ? el : DEFAULT_ELEMENT_KEYS;
        hotkeys.groups = (document.getElementById('hk-groups') as HTMLInputElement).value.trim();   // leer = keine
        
        localStorage.setItem('chemable-hotkeys', JSON.stringify(hotkeys));
        if (hotkeyDialog) hotkeyDialog.style.display = 'none';
    });
}