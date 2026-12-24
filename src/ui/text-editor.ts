import { state } from "../state";
import { toClient } from "../core/view";
import { Atom } from "../types";
import { uiState } from "../core/ui-state";
import { parseLabel, hill, massOf, ATOMIC_MASS } from "../chemistry/formula";

// Was das Label chemisch bedeutet – live unter dem Eingabefeld
function updateChemInfo() {
    const input = document.getElementById('custom-text-input') as HTMLInputElement;
    const chem = document.getElementById('custom-text-chem') as HTMLInputElement;
    const info = document.getElementById('custom-text-chem-info')!;
    const v = input.value.trim();
    info.style.color = "#666";
    if (!chem.checked) { info.textContent = "Plain text – not counted in the formula."; return; }
    if (!v) { info.textContent = atomToEdit && atomToEdit.element !== "TEXT" ? `Shows the atom (${atomToEdit.element}).` : ""; return; }
    const c = parseLabel(v);
    if (c) { const m = massOf(c); info.textContent = `= ${hill(c)}${m != null ? ` · ${m.toFixed(2)} g/mol` : ""}`; return; }
    info.style.color = "#b45309";
    info.textContent = "Not recognized. Define it once: draw it with an Attach ≀ bond, select, right-click → Save as residue.";
}

export let atomToEdit: Atom | null = null;

export function openTextEditor(atom: Atom, canvas: HTMLCanvasElement) {
    const textEditorDiv = document.getElementById('custom-text-editor')!;
    const textEditorInput = document.getElementById('custom-text-input') as HTMLInputElement;
    const textEditorFlip = document.getElementById('custom-text-flip') as HTMLInputElement;
    const textEditorAlign = document.getElementById('custom-text-align') as HTMLInputElement;

    atomToEdit = atom;
    const rect = canvas.getBoundingClientRect();
    const sc = toClient(atom.x, atom.y, canvas);
    textEditorDiv.style.left = sc.x + 'px';
    textEditorDiv.style.top = (sc.y - 50) + 'px';
    textEditorDiv.style.display = 'block';
    textEditorInput.value = atom.customLabel || "";
    textEditorFlip.checked = atom.autoFlip || false;
    textEditorAlign.checked = atom.alignFirstLetter || false;
    (document.getElementById('custom-text-chem') as HTMLInputElement).checked = atom.element !== "TEXT";
    updateChemInfo();
    setTimeout(() => { textEditorInput.focus(); textEditorInput.select(); }, 10);   // Tippen ersetzt den Text
}

export function initTextEditor(render: () => void) {
    const textEditorDiv = document.getElementById('custom-text-editor')!;
    const textEditorInput = document.getElementById('custom-text-input') as HTMLInputElement;
    const textEditorFlip = document.getElementById('custom-text-flip') as HTMLInputElement;
    const textEditorAlign = document.getElementById('custom-text-align') as HTMLInputElement;

    function saveCustomText() {
        if (atomToEdit) {
            state.saveState();
            const val = textEditorInput.value.trim();
            atomToEdit.customLabel = val === "" ? undefined : val;
            atomToEdit.autoFlip = textEditorFlip.checked;
            atomToEdit.alignFirstLetter = textEditorAlign.checked;
            // Freier Text <-> chemisches Label (Platzhalter-Atom R, Zusammensetzung aus dem Label)
            const chem = (document.getElementById('custom-text-chem') as HTMLInputElement).checked;
            if (chem && atomToEdit.element === "TEXT") atomToEdit.element = val && ATOMIC_MASS[val] ? val : "R";
            else if (!chem && atomToEdit.element !== "TEXT") atomToEdit.element = "TEXT";
            atomToEdit = null;
            textEditorDiv.style.display = 'none';
            render();
        }
    }

    document.getElementById('custom-text-save')?.addEventListener('click', saveCustomText);
    textEditorInput.addEventListener('input', updateChemInfo);
    document.getElementById('custom-text-chem')?.addEventListener('change', updateChemInfo);
    textEditorInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveCustomText();
        if (e.key === 'Escape') {
            atomToEdit = null;
            textEditorDiv.style.display = 'none';
        }
    });
}