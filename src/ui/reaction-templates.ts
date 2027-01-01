// src/ui/reaction-templates.ts
// Reaktionsvorlagen: Reagenzien, Katalysatoren, Lösungsmittel (mit Äquivalenten) und Bedingungen einer Tabelle
// als Datei in <Benutzerdaten>/reactions. Angewendet auf gezeichnetes Edukt und Produkt entsteht der Pfeil
// mit dem Reagenzientext und – über "Fill from drawing" – eine Tabelle mit den richtigen Äquivalenten.
import { readYamlFile, writeYamlFile } from "../io/yaml";
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer } from "electron";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { getLive, syncStructures } from "../chemistry/structures";
import { ReactionTable, Role, fmt } from "../io/tables";
import type { ParsedItem } from "../chemistry/reaction-detect";

// procedure: Durchführung mit Platzhaltern ({SM}, {SM.m} mg, {P} …), siehe procedureText in io/tables
// si: Durchführung fürs SI (Stichpunkte, siehe analytics/si-phrases)
export interface ReactionTemplate { type: "chemable-reaction"; version: 1; name: string; items: ParsedItem[]; conditions: string;
                                    procedure?: string; si?: string; file?: string }

let dir: string | null = null;
const README = `Chemable reaction templates
===========================
Each .chemreaction file is one reaction type: reagents, catalysts and solvents with their equivalents,
plus the conditions. Save one from a reaction table (More > Save as reaction template), apply it with
Data > Apply reaction template after drawing the starting material and the product.
The files are plain text (YAML) – you can read and edit them and copy them to colleagues.
`;
const STARTERS: Omit<ReactionTemplate, "type" | "version">[] = [
    { name: "TBS protection", items: [{ name: "TBSCl", role: "reagent", equiv: 1.2 }, { name: "Imidazole", role: "reagent", equiv: 2.5 },
        { name: "DMF", role: "solvent", cRxn: 0.5 }], conditions: "rt, 16 h" },
    { name: "Boc protection", items: [{ name: "Boc2O", role: "reagent", equiv: 1.2 }, { name: "Et3N", role: "reagent", equiv: 1.5 },
        { name: "DMAP", role: "catalyst", equiv: 0.05 }, { name: "DCM", role: "solvent", cRxn: 0.2 }], conditions: "rt, 4 h" },
    { name: "NaBH4 reduction", items: [{ name: "NaBH4", role: "reagent", equiv: 1.5 }, { name: "MeOH", role: "solvent", cRxn: 0.2 }],
        conditions: "0 °C → rt, 1 h",
        procedure: "To a solution of {SM} ({SM.m} mg, {SM.n} mmol) in MeOH ({MeOH.V} mL) at 0 °C, NaBH4 ({NaBH4.m} mg, {NaBH4.n} mmol, " +
                   "{NaBH4.equiv} equiv) was added in portions. The mixture was stirred at rt for 1 h, quenched with sat. aq. NH4Cl " +
                   "and extracted with EtOAc. The combined organic layers were dried (Na2SO4) and concentrated to give {P} ({P.m} mg, {P.yield} %)." },
    { name: "Swern oxidation", items: [{ name: "Oxalyl chloride", role: "reagent", equiv: 1.5 }, { name: "DMSO", role: "reagent", equiv: 3 },
        { name: "Et3N", role: "reagent", equiv: 5 }, { name: "DCM", role: "solvent", cRxn: 0.1 }], conditions: "−78 °C → rt" },
];
const safe = (n: string) => n.trim().replace(/[\\/:*?"<>|]/g, "-");

export async function initReactionTemplates() {
    try {
        const base: string = await ipcRenderer.invoke("get-user-data-path");
        dir = path.join(base, "reactions");
        const fresh = !fs.existsSync(dir);
        fs.mkdirSync(dir, { recursive: true });
        if (!fs.existsSync(path.join(dir, "README.txt"))) fs.writeFileSync(path.join(dir, "README.txt"), README, "utf8");
        // Beim ersten Start ein paar Beispiele, damit man sieht, wie es geht
        if (fresh) for (const s of STARTERS) writeTemplate({ type: "chemable-reaction", version: 1, ...s });
    } catch (e) { console.warn("Reaction templates folder unavailable:", e); dir = null; }
}
export const openTemplatesFolder = () => { if (dir) ipcRenderer.invoke("open-path", dir); };

function writeTemplate(t: ReactionTemplate) {
    if (!dir) throw new Error("No templates folder");
    const { file, ...data } = t;
    writeYamlFile(path.join(dir, safe(t.name) + ".chemreaction"), data);
}

export function listTemplates(): ReactionTemplate[] {
    if (!dir) return [];
    const out: ReactionTemplate[] = [];
    for (const f of fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith(".chemreaction")).sort()) {
        try {
            const d = readYamlFile(path.join(dir, f));
            if (d?.type === "chemable-reaction" && Array.isArray(d.items)) out.push({ ...d, name: d.name || f.replace(/\.chemreaction$/i, ""), file: path.join(dir, f) });
        } catch { /* kaputte Datei überspringen */ }
    }
    return out;
}

// Aus einer Tabelle: alles außer Edukten und Produkten, dazu die Bedingungen
export function templateFromTable(t: ReactionTable, name: string, procedure?: string): ReactionTemplate {
    const items: ParsedItem[] = t.rows.filter(r => r.role !== "reactant" && r.role !== "product" && r.name.trim()).map(r => ({
        name: r.name.trim(), role: r.role as Role,
        ...(r.driver === "equiv" && r.equiv != null ? { equiv: r.equiv } : {}),
        ...(r.c != null ? { c: r.c } : {}),
        ...(r.driver === "cRxn" && r.cRxn != null ? { cRxn: r.cRxn } : {}),
    }));
    const conditions = t.notes.split(/\r?\n/).find(l => /^conditions:/i.test(l.trim()))?.replace(/^\s*conditions:\s*/i, "").trim() ?? "";
    // Die SI-Fassung kommt mit: sie steht in Stichpunkten da und passt damit auf jeden neuen Ansatz
    return { type: "chemable-reaction", version: 1, name, items, conditions,
             ...(procedure?.trim() ? { procedure: procedure.trim() } : {}), ...(t.si?.trim() ? { si: t.si.trim() } : {}) };
}
export function saveTemplate(t: ReactionTemplate): string {
    if (!dir) throw new Error("No templates folder");
    const p = path.join(dir, safe(t.name) + ".chemreaction");
    if (fs.existsSync(p) && !confirm(`A template "${t.name}" exists. Replace it?`)) return "";
    writeTemplate(t);
    return p;
}

// Text am Pfeil: oben Reagenzien und Katalysatoren, unten Lösungsmittel und Bedingungen
function templateParts(t: ReactionTemplate): { top: string[]; bottom: string[] } {
    const amount = (i: ParsedItem) => {
        const parts: string[] = [];
        if (i.c != null) parts.push(`${fmt(i.c)} M`);
        if (i.role === "catalyst" && i.equiv != null) parts.push(`${fmt(i.equiv * 100)} mol%`);
        else if (i.equiv != null) parts.push(`${fmt(i.equiv)} eq`);
        return parts.length ? ` (${parts.join(", ")})` : "";
    };
    const top = t.items.filter(i => i.role !== "solvent").map(i => i.name + amount(i));
    const bottom = [...t.items.filter(i => i.role === "solvent").map(i => i.name + (i.cRxn != null ? ` (${fmt(i.cRxn)} M)` : "")),
                    ...t.conditions.split(/,\s*(?!\d)/).map(s => s.trim()).filter(Boolean)];
    return { top, bottom };
}
export function templateLines(t: ReactionTemplate): [string, string] {
    const p = templateParts(t);
    return [p.top.join(", "), p.bottom.join(", ")];
}
// Teile zu Zeilen von höchstens ~24 Zeichen zusammenfassen (wie in gedruckten Schemata)
function wrap(parts: string[], max = 24): string[] {
    const lines: string[] = [];
    for (const p of parts) {
        const last = lines[lines.length - 1];
        if (last != null && last.length + 2 + p.length <= max) lines[lines.length - 1] = `${last}, ${p}`;
        else lines.push(p);
    }
    return lines.map((l, i) => i < lines.length - 1 ? l + "," : l);
}

// Pfeil und Text zwischen Edukt (links) und Produkt (rechts) zeichnen. Gibt die beteiligten Atome und den Pfeil zurück.
export function drawTemplate(t: ReactionTemplate): { atomIds: number[]; arrowId: number } | null {
    syncStructures();
    const sel = state.getSelectedAtomIds();
    const structs = getLive().filter(s => !sel.size || s.atomIds.some(id => sel.has(id)))
        .sort((a, b) => (a.minX + a.maxX) - (b.minX + b.maxX));
    if (!structs.length) { alert("Draw the starting material and the product first (or select them)."); return null; }
    if (!sel.size && structs.length > 2) { alert("Select the starting material and the product first."); return null; }
    const sm = structs[0], pr = structs.length > 1 ? structs[structs.length - 1] : null;
    const fsz = uiState.currentFontSize;
    const parts = templateParts(t), top = wrap(parts.top), bottom = wrap(parts.bottom);
    // Pfeil so lang wie die längste Textzeile (gemessen in der Schrift der Zeichnung)
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `bold ${fsz}px ${uiState.globalFontFamily || "Arial"}`;
    const L = Math.max(110, ...[...top, ...bottom].map(l => ctx.measureText(l).width + 40));
    const cy = (sm.minY + sm.maxY) / 2;
    const x1 = sm.maxX + 25;

    state.saveState();
    let x2 = x1 + L;
    if (pr) {
        // Produkt nach rechts schieben, wenn der Pfeil samt Text nicht dazwischen passt
        const d = Math.max(0, L - (pr.minX - 25 - x1)), ids = new Set(pr.atomIds);
        if (d) for (const a of state.getAtoms()) if (ids.has(a.id)) a.x += d;
        x2 = pr.minX + d - 25;
    }
    const arrow = { id: state.getNextId(), kind: "arrow", x1, y1: cy, x2, y2: cy, bow: 0, color: uiState.globalColor, lineWidth: uiState.globalLineWidth };
    state.addGraphic(arrow);
    const ids = [...sm.atomIds, ...(pr?.atomIds ?? [])];
    const addText = (label: string, y: number) => {
        if (!label) return;
        const a = { id: state.getNextId(), element: "TEXT", customLabel: label, x: (x1 + x2) / 2, y };
        state.addAtom(a); ids.push(a.id);
    };
    const lh = fsz * 1.15;
    top.forEach((l, i) => addText(l, cy - fsz * 0.95 - (top.length - 1 - i) * lh));
    bottom.forEach((l, i) => addText(l, cy + fsz * 0.95 + i * lh));
    return { atomIds: ids, arrowId: arrow.id };
}

// Auswahlfenster
export function openTemplatePicker(onPick: (t: ReactionTemplate) => void) {
    document.getElementById("chem-template-picker")?.remove();
    const list = listTemplates();
    const back = document.createElement("div");
    back.id = "chem-template-picker";
    back.style.cssText = "position:fixed;inset:0;z-index:2950;background:rgba(40,44,52,0.35);display:flex;align-items:center;justify-content:center;";
    const box = document.createElement("div");
    box.style.cssText = "background:#fff;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,0.3);width:440px;max-height:70vh;display:flex;flex-direction:column;font:13px sans-serif;";
    const head = document.createElement("div");
    head.style.cssText = "padding:12px 16px 6px;";
    head.innerHTML = `<div style="font-weight:700;font-size:14px;">Apply reaction template</div>` +
        `<div style="color:#666;font-size:12px;margin-top:3px;">Draws the arrow with reagents between the selected starting material (left) and product (right), then fills a new reaction table.</div>`;
    const items = document.createElement("div");
    items.style.cssText = "overflow:auto;padding:4px 8px;";
    const shut = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } };
    addEventListener("keydown", onKey, true);
    if (!list.length) items.innerHTML = `<div style="padding:12px;color:#777;">No templates yet. Save one from a reaction table (More ▾ → Save as reaction template).</div>`;
    for (const t of list) {
        const [top, bottom] = templateLines(t);
        const it = document.createElement("div");
        it.style.cssText = "padding:7px 9px;border-radius:6px;cursor:pointer;";
        it.onmouseenter = () => it.style.background = "#eef3ff"; it.onmouseleave = () => it.style.background = "";
        const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
        it.innerHTML = `<div style="font-weight:600;color:#2a62d4;">${esc(t.name)}</div><div style="color:#444;font-size:12px;">${esc(top)}</div><div style="color:#777;font-size:12px;">${esc(bottom)}</div>`;
        it.onclick = () => { shut(); onPick(t); };
        items.appendChild(it);
    }
    const foot = document.createElement("div");
    foot.style.cssText = "display:flex;justify-content:space-between;padding:8px 14px 12px;border-top:1px solid #eee;";
    const folder = document.createElement("a");
    folder.textContent = "Open templates folder"; folder.style.cssText = "color:#2a62d4;cursor:pointer;font-size:12px;align-self:center;";
    folder.onclick = openTemplatesFolder;
    const cancel = document.createElement("button");
    cancel.textContent = "Cancel"; cancel.style.cssText = "padding:4px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;";
    cancel.onclick = shut;
    foot.append(folder, cancel);
    box.append(head, items, foot);
    back.appendChild(box);
    back.onclick = e => { if (e.target === back) shut(); };
    document.body.appendChild(back);
}
