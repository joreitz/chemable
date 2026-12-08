// src/core/clipboard.ts
import { clipboard } from 'electron';
import { state } from "../state";
import { uiState } from "./ui-state";
import { setMode } from "../ui/toolbar";
import { writeDefaultClipboard } from "./office-clipboard";
import { Atom, Bond } from "../types";
import { selectedPlainText } from "../ui/text-popover";
import { payloadFromClipboard } from "./embed-data";

let clipboardData: { atoms: Atom[], bonds: Bond[] } | null = null;

export function copySelection() {
    const selectedIds = state.getSelectedAtomIds();
    if (selectedIds.size === 0) return;
    
    const atoms = state.getAtoms().filter(a => selectedIds.has(a.id));
    const bonds = state.getBonds().filter(b => selectedIds.has(b.id1) && selectedIds.has(b.id2));
    
    clipboardData = JSON.parse(JSON.stringify({ atoms, bonds }));

    // Bild in Druckgröße mit DPI-Angabe (+ markierte Texte als reiner Text, z. B. DOI)
    writeDefaultClipboard(selectedPlainText());
}

export function pasteSelection(render: () => void) {
    state.saveState();
    
    let pastedAtoms: Atom[] | null = null;
    let pastedBonds: Bond[] | null = null;
    let pastedGraphics: any[] = [];
    const sysHtml = clipboard.readHTML() || "";

    // Bild mit Chemable-Daten (aus Chemable kopiert oder aus Word/LibreOffice/ONLYOFFICE zurück)
    const embedded = payloadFromClipboard();
    if (embedded) {
        const ids = new Set(embedded.atoms.map(a => a.id));
        pastedAtoms = embedded.atoms;
        pastedBonds = embedded.bonds.filter(b => ids.has(b.id1) && ids.has(b.id2));
        pastedGraphics = embedded.graphics ?? [];
    }

    const match = sysHtml.match(/CHEMABLE_JSON_START (.*?) CHEMABLE_JSON_END/);
    if (!pastedAtoms && match && match[1]) {
        try {
            const parsed = JSON.parse(match[1]);
            pastedAtoms = parsed.atoms;
            pastedBonds = parsed.bonds;
        } catch(e) {}
    }

    if (!pastedAtoms && clipboardData) {
        pastedAtoms = JSON.parse(JSON.stringify(clipboardData.atoms));
        pastedBonds = JSON.parse(JSON.stringify(clipboardData.bonds));
    }

    if (!pastedAtoms || (pastedAtoms.length === 0 && pastedGraphics.length === 0)) return;

    const idMap = new Map<number, number>();
    const pastedAtomIds: number[] = [];

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pastedAtoms.forEach(a => {
        minX = Math.min(minX, a.x); minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x); maxY = Math.max(maxY, a.y);
    });
    pastedGraphics.forEach(g => {
        minX = Math.min(minX, g.x1, g.x2); minY = Math.min(minY, g.y1, g.y2);
        maxX = Math.max(maxX, g.x1, g.x2); maxY = Math.max(maxY, g.y1, g.y2);
    });
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const dx = uiState.currentMouseX - centerX;
    const dy = uiState.currentMouseY - centerY;

    pastedAtoms.forEach(a => {
        const newId = state.getNextId();
        idMap.set(a.id, newId);
        state.addAtom({ ...a, id: newId, x: a.x + dx, y: a.y + dy });
        pastedAtomIds.push(newId);
    });

    if (pastedBonds) {
        pastedBonds.forEach(b => {
            state.addBond({ ...b, id1: idMap.get(b.id1)!, id2: idMap.get(b.id2)! });
        });
    }
    // Pfeile, Kästen, Orbitale: neue IDs, Bezüge auf Atome umschreiben
    const newGraphicIds: number[] = [];
    for (const g of pastedGraphics) {
        const ng: any = { ...g, id: state.getNextId(), x1: g.x1 + dx, y1: g.y1 + dy, x2: g.x2 + dx, y2: g.y2 + dy };
        if (g.anchor != null) ng.anchor = idMap.get(g.anchor);
        if (g.atomRefs) {
            const refs = g.atomRefs.map((id: number) => idMap.get(id));
            if (refs.every((id: any) => id != null)) ng.atomRefs = refs; else delete ng.atomRefs;
        }
        state.addGraphic(ng); newGraphicIds.push(ng.id);
    }

    state.clearSelection();
    state.selectAtoms(pastedAtomIds);
    if (newGraphicIds.length) state.selectGraphics(newGraphicIds);
    setMode("select"); 
    
    uiState.isDraggingSelection = true;
    uiState.dragStartX = uiState.currentMouseX;
    uiState.dragStartY = uiState.currentMouseY;
    
    render();
}

export function cutSelection(render: () => void) {
    copySelection(); 
    if (state.getSelectedAtomIds().size === 0) return;
    
    state.saveState();
    const selectedIds = state.getSelectedAtomIds();
    state.setAtoms(state.getAtoms().filter(a => !selectedIds.has(a.id)));
    state.setBonds(state.getBonds().filter(b => !selectedIds.has(b.id1) && !selectedIds.has(b.id2)));
    state.clearSelection();
    render();
}