import { state } from "../state";
import { saveSelectionAsTemplate } from "../chemistry/user-templates";
import { refreshTemplateMenu } from "./template-menu";
import { openResidueDialog } from "./residue-dialog";
import { cleanUp, scaleToBondLength } from "../chemistry/layout";
import { applyReactionTemplate } from "./table-panel";
import { copyForWord, copyAsSvg } from "../core/office-clipboard";
import { moleculesOf, autoNumber, clearNumbers, numberable, startRenumber, finishRenumber, renumbering, setRenumberListener } from "../chemistry/atom-numbers";
import { findAtomNearPosition } from "../geometry";
import { toWorld, px } from "../core/view";
import { openAnalytics } from "../analytics/analytics-panel";
import { getLive, getRecords } from "../chemistry/structures";
import type { Atom } from "../types";
import { clipboard } from "electron";
import { nameOf } from "./name-overlay";

// Systematische Namen der markierten Strukturen (sonst der unter dem Mauszeiger)
function iupacNames(ids: Set<number>): { names: string[]; reason: string } {
    const names: string[] = [];
    let reason = "";
    for (const s of getLive().filter(s => s.atomIds.some(id => ids.has(id)))) {
        const r = nameOf(s);
        if (r.name) names.push(r.name); else reason ||= r.reason === "pending" ? "still computing" : r.reason ?? "";
    }
    return { names, reason };
}

// Name der Struktur (markiert oder unter dem Mauszeiger) für die Analytik
function analyticsName(mols: Atom[][], under: Atom | null | undefined): string | null {
    const ids = new Set((mols[0] ?? (under ? [under] : [])).map(a => a.id));
    const live = getLive().find(s => s.atomIds.some(id => ids.has(id)));
    const name = live ? getRecords().get(live.id)?.name.trim() : "";
    return name || null;
}

let menuEl: HTMLDivElement | null = null;
let dlgEl: HTMLDivElement | null = null;
let renderFn: () => void = () => {};

export function initContextMenu(render: () => void) {
    renderFn = render;
    menuEl = document.getElementById("canvas-context-menu") as HTMLDivElement;
    dlgEl = document.getElementById("tpl-save-dialog") as HTMLDivElement;

    document.addEventListener("mousedown", e => {
        if (menuEl && menuEl.style.display === "block" && !menuEl.contains(e.target as Node)) closeContextMenu();
    }, true);
    document.addEventListener("keydown", e => { if (e.key === "Escape") { closeContextMenu(); closeSaveDialog(); } });
    // Umnummerieren: Hinweisleiste, Esc / Enter beendet
    setRenumberListener(active => {
        document.getElementById("chem-renumber-bar")?.remove();
        if (active) {
            const bar = document.createElement("div");
            bar.id = "chem-renumber-bar";
            bar.style.cssText = "position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:900;padding:6px 12px;background:#fff;" +
                "border:1px solid #3d6be0;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,0.15);font:13px sans-serif;color:#222;display:flex;gap:10px;align-items:center;";
            const t = document.createElement("span");
            t.textContent = "Click the carbons in order: 1, 2, 3 … The rest keep their order. Click the last one again to undo it. Enter or Esc to finish.";
            const b = document.createElement("button");
            b.textContent = "Done";
            b.style.cssText = "padding:3px 10px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;";
            b.onclick = () => { finishRenumber(); renderFn(); };
            bar.append(t, b);
            document.body.appendChild(bar);
        }
        renderFn();
    });
    document.addEventListener("keydown", e => {
        if (renumbering() && (e.key === "Escape" || e.key === "Enter")) { e.preventDefault(); e.stopImmediatePropagation(); finishRenumber(); renderFn(); }
    }, true);

    document.getElementById("tpl-save-ok")?.addEventListener("click", () => {
        const inp = document.getElementById("tpl-save-name") as HTMLInputElement;
        const res = saveSelectionAsTemplate(inp.value.trim());
        alert(res.msg);
        if (res.ok) { refreshTemplateMenu(renderFn); closeSaveDialog(); }
    });
    document.getElementById("tpl-save-cancel")?.addEventListener("click", closeSaveDialog);
}

export function closeContextMenu() { if (menuEl) menuEl.style.display = "none"; }
function closeSaveDialog() { if (dlgEl) dlgEl.style.display = "none"; }

export function openContextMenu(clientX: number, clientY: number) {
    if (!menuEl) return;
    const sel = state.getSelectedAtomIds(), n = sel.size;
    const hasAttach = state.getBonds().some(b => b.type === 7 && sel.has(b.id1) && sel.has(b.id2));
    // Atomnummern: für die markierten Moleküle, sonst das unter dem Mauszeiger
    const canvas = document.getElementById("chemBoard") as HTMLCanvasElement;
    const w = toWorld(clientX, clientY, canvas);
    const under = findAtomNearPosition(w.x, w.y, state.getAtoms(), px(20));
    const mols = moleculesOf(n ? sel : under ? [under.id] : []).filter(m => m.some(numberable));
    const numbered = mols.some(m => m.some(a => a.num != null));
    const numberItems = [
        { label: numbered ? "Renumber atoms automatically" : "Number atoms", off: !mols.length,
          run: () => { state.saveState(); mols.forEach(autoNumber); renderFn(); } },
        { label: "Number atoms by clicking…", off: mols.length !== 1, run: () => { startRenumber(mols[0]); renderFn(); } },
        { label: "Remove atom numbers", off: !numbered, run: () => { state.saveState(); mols.forEach(clearNumbers); renderFn(); } },
    ];
    const iu = iupacNames(new Set(n ? sel : under ? [under.id] : []));
    const items: { label: string; off: boolean; run: () => void; title?: string }[] = [
        { label: `Save as template…  (${n})`, off: n < 2, run: openSaveDialog },
        { label: "Save as residue…", off: !hasAttach, run: openResidueDialog },
        { label: n ? "Copy for Word (image)" : "Copy all for Word (image)", off: false, run: () => { copyForWord(); } },
        { label: n ? "Copy as SVG (vector)" : "Copy all as SVG (vector)", off: false, run: () => { copyAsSvg(); } },
        { label: iu.names.length > 1 ? "Copy IUPAC names" : "Copy IUPAC name", off: !iu.names.length,
          title: iu.names.length ? iu.names.join("\n") : iu.reason ? `Not supported yet: ${iu.reason}` : "Right-click a structure or select it",
          run: () => { clipboard.writeText(iu.names.join("\n")); } },
        { label: "Clean up structure", off: n < 1, run: () => { cleanUp(renderFn); } },
        { label: "Scale to standard bond length", off: n < 2, run: () => { scaleToBondLength(renderFn); } },
        ...numberItems,
        { label: "Analytics…", off: false, run: () => { openAnalytics(analyticsName(mols, under) ?? undefined); } },
        { label: "Apply reaction template…", off: n < 1, run: applyReactionTemplate },
        { label: "Duplicate", off: n < 1, run: duplicateSelection },
        { label: "Delete", off: n < 1, run: deleteSelection },
        { label: "Clear selection", off: n < 1, run: () => { state.clearSelection(); renderFn(); } },
    ];
    menuEl.innerHTML = "";
    items.forEach(it => {
        const b = document.createElement("button");
        b.textContent = it.label; b.disabled = it.off;
        if (it.title) b.title = it.title;
        b.onclick = () => { closeContextMenu(); it.run(); };
        menuEl!.appendChild(b);
    });
    menuEl.style.left = clientX + "px";
    menuEl.style.top = clientY + "px";
    menuEl.style.display = "block";
}

function openSaveDialog() {
    if (!dlgEl) return;
    const inp = document.getElementById("tpl-save-name") as HTMLInputElement;
    inp.value = ""; dlgEl.style.display = "block"; inp.focus();
}

function duplicateSelection() {
    const atoms = state.getAtoms(), bonds = state.getBonds(), sel = state.getSelectedAtomIds();
    state.saveState();
    const map = new Map<number, number>();
    atoms.filter(a => sel.has(a.id)).forEach(a => {
        const id = state.getNextId(); map.set(a.id, id);
        state.addAtom({ ...a, id, x: a.x + 30, y: a.y + 30 });
    });
    bonds.filter(b => sel.has(b.id1) && sel.has(b.id2))
         .forEach(b => state.addBond({ ...b, id1: map.get(b.id1)!, id2: map.get(b.id2)! }));
    state.selectAtoms([...map.values()]);
    renderFn();
}

// Markierte Atome (mit ihren Bindungen) und markierte Grafiken in einem Undo-Schritt löschen
export function deleteSelection() {
    const sel = state.getSelectedAtomIds(), gsel = state.getSelectedGraphicIds();
    state.saveState();
    state.setBonds(state.getBonds().filter(b => !sel.has(b.id1) && !sel.has(b.id2)));
    state.setAtoms(state.getAtoms().filter(a => !sel.has(a.id)));
    if (gsel.size) state.removeGraphics(new Set(gsel));
    state.clearSelection();
    state.clearGraphicSelection();
    renderFn();
}