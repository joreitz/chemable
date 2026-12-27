// src/ui/residue-dialog.ts
// "Save as residue…": markierte Zeichnung (mit Anknüpfungsbindung) als eigenen Rest speichern.
import { state } from "../state";
import { analyzeResidue, saveResidue, openResiduesFolder, residuesDir } from "../chemistry/residues";
import { isBuiltinAbbreviation } from "../chemistry/formula";

export function openResidueDialog() {
    document.getElementById("residue-dialog")?.remove();
    const sel = state.getSelectedAtomIds();
    const atoms = state.getAtoms().filter(a => sel.has(a.id));
    const bonds = state.getBonds().filter(b => sel.has(b.id1) && sel.has(b.id2));
    let an = analyzeResidue(atoms, bonds);

    const box = document.createElement("div");
    box.id = "residue-dialog";
    box.style.cssText = "position:fixed;left:50%;top:30%;transform:translate(-50%,0);z-index:1100;width:340px;padding:16px 18px 14px;" +
                        "background:#fff;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,0.18);font-size:13px;line-height:1.45;color:#222;";
    const infoHtml = () => an.ok ? `Contributes <b>${an.formula}</b> · ${an.mw?.toFixed(2)} g/mol, attached via ${an.attach.customLabel || an.attach.element}.`
                       : `<span style="color:#b45309;">${an.msg}</span>`;
    box.innerHTML =
        `<div style="font-size:15px;font-weight:700;margin-bottom:8px;">Save as residue</div>` +
        `<input id="residue-name" type="text" placeholder="Name, e.g. OTf" style="width:100%;box-sizing:border-box;padding:5px 7px;font-size:13px;border:1px solid #ccc;border-radius:6px;">` +
        `<label style="display:flex;align-items:center;gap:6px;margin-top:8px;color:#444;cursor:pointer;" title="For ligands like COD or PPh3: they keep all hydrogens and attach with a dashed coordination bond">` +
        `<input id="residue-ligand" type="checkbox"> Ligand (coordinates, keeps all H)</label>` +
        `<div id="residue-info" style="color:#555;margin:6px 0 2px;">${infoHtml()}</div>` +
        `<div id="residue-note" style="color:#888;font-size:12px;min-height:16px;"></div>` +
        `<div style="display:flex;align-items:center;gap:8px;margin-top:10px;">` +
        `<a id="residue-folder" href="#" style="color:#2a62d4;font-size:12px;flex:1;" title="${residuesDir() ?? ""}">Open residues folder</a>` +
        `<button id="residue-cancel" style="padding:5px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;">Cancel</button>` +
        `<button id="residue-save" style="padding:5px 14px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;">Save</button></div>`;
    document.body.appendChild(box);

    const inp = box.querySelector("#residue-name") as HTMLInputElement;
    const note = box.querySelector("#residue-note") as HTMLDivElement;
    const save = box.querySelector("#residue-save") as HTMLButtonElement;
    const names = () => inp.value.split(",").map(s => s.trim()).filter(Boolean);
    const lig = box.querySelector("#residue-ligand") as HTMLInputElement;
    lig.onchange = () => { an = analyzeResidue(atoms, bonds, lig.checked); box.querySelector("#residue-info")!.innerHTML = infoHtml(); };
    const close = () => box.remove();
    save.disabled = !an.ok; if (!an.ok) save.style.opacity = "0.5";
    inp.oninput = () => {
        const b = names().filter(isBuiltinAbbreviation);
        note.textContent = b.length ? `Replaces the built-in ${b.join(", ")}.` : names().length ? "Valid in all drawings. A reversed name (OTf ↔ TfO) is added automatically." : "";
    };
    save.onclick = () => {
        const r = saveResidue(names(), atoms, bonds, lig.checked);
        if (!r.ok) { note.style.color = "#b45309"; note.textContent = r.msg; return; }
        close();
    };
    box.querySelector("#residue-cancel")!.addEventListener("click", close);
    box.querySelector("#residue-folder")!.addEventListener("click", e => { e.preventDefault(); openResiduesFolder(); });
    box.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Escape") close();
        if (e.key === "Enter" && !save.disabled) save.click();
    });
    setTimeout(() => inp.focus(), 10);
}
