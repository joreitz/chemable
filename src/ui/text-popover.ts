// src/ui/text-popover.ts
// Rechtsklick auf einen Text: Text markierbar anzeigen, kopieren, DOIs/URLs öffnen, bearbeiten.
import { clipboard, ipcRenderer } from "electron";
import { Atom } from "../types";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { openTextEditor } from "./text-editor";

// Gespeicherter Text ohne unsichtbare Schutzzeichen (CDXML-Import) und ohne Formatierungs-Markup
export function plainText(a: Atom): string {
    return (a.customLabel ?? "").replace(/⁠/g, "").replace(/_\((.*?)\)/g, "$1").replace(/\^\((.*?)\)/g, "$1");
}

// Texte der Auswahl in Lesereihenfolge (für die System-Zwischenablage)
export function selectedPlainText(): string {
    const sel = state.getSelectedAtomIds();
    return state.getAtoms().filter(a => sel.has(a.id) && a.element === "TEXT")
        .sort((a, b) => Math.abs(a.y - b.y) > 8 ? a.y - b.y : a.x - b.x)
        .map(plainText).join("\n");
}

let measureCtx: CanvasRenderingContext2D | null = null;
// Text-Atom unter dem Mauszeiger – über die ganze Textbreite, nicht nur die Mitte
export function textAtomAt(x: number, y: number): Atom | null {
    measureCtx ??= document.createElement("canvas").getContext("2d");
    const fs = uiState.currentFontSize;
    for (const a of [...state.getAtoms()].reverse()) {
        if (a.element !== "TEXT") continue;
        measureCtx!.font = `${fs}px ${a.fontFamily || uiState.globalFontFamily}`;
        const w = measureCtx!.measureText(plainText(a)).width;
        if (Math.abs(x - a.x) <= w / 2 + 6 && Math.abs(y - a.y) <= fs * 0.65) return a;
    }
    return null;
}

export function findLink(text: string): { url: string; label: string } | null {
    const url = /https?:\/\/[^\s]+/i.exec(text);
    if (url) return { url: url[0], label: "Open link" };
    const doi = /\b10\.\d{4,9}\/[^\s"<>]+/i.exec(text);
    if (doi) return { url: "https://doi.org/" + doi[0].replace(/[.,;)]+$/, ""), label: "Open DOI" };
    return null;
}

let pop: HTMLDivElement | null = null;
export function closeTextPopover() { pop?.remove(); pop = null; }

export function openTextPopover(atom: Atom, clientX: number, clientY: number, canvas: HTMLCanvasElement) {
    closeTextPopover();
    const text = plainText(atom);
    pop = document.createElement("div");
    pop.className = "glass-panel";
    pop.style.cssText = `position:fixed;left:${clientX + 6}px;top:${clientY + 6}px;z-index:1000;padding:8px;width:320px;` +
                        "display:flex;flex-direction:column;gap:6px;font-size:12px;";
    const ta = document.createElement("textarea");
    ta.value = text; ta.readOnly = true; ta.rows = Math.min(4, Math.max(1, Math.ceil(text.length / 42)));
    ta.style.cssText = "width:100%;box-sizing:border-box;resize:none;font:12px monospace;padding:4px;user-select:text;";
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:6px;";
    const btn = (label: string, fn: () => void, primary = false) => {
        const b = document.createElement("button");
        b.textContent = label;
        b.style.cssText = `padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;border:1px solid ${primary ? "#3d6be0" : "#ccc"};` +
                          `background:${primary ? "#3d6be0" : "#fff"};color:${primary ? "#fff" : "#222"};`;
        b.onclick = fn; row.appendChild(b); return b;
    };
    const copy = btn("Copy", () => {
        // Nur der markierte Teil, falls etwas markiert ist
        const part = ta.selectionStart !== ta.selectionEnd ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ta.value;
        clipboard.writeText(part);
        copy.textContent = "Copied ✓"; setTimeout(() => { copy.textContent = "Copy"; }, 1200);
    }, true);
    const link = findLink(text);
    if (link) btn(link.label, () => { ipcRenderer.invoke("open-external", link.url); closeTextPopover(); }).title = link.url;
    btn("Edit", () => { closeTextPopover(); openTextEditor(atom, canvas); });
    pop.append(ta, row);
    document.body.appendChild(pop);
    ta.focus(); ta.select();
    // Im Fenster halten
    const r = pop.getBoundingClientRect();
    if (r.right > innerWidth - 8) pop.style.left = `${innerWidth - r.width - 8}px`;
    if (r.bottom > innerHeight - 8) pop.style.top = `${clientY - r.height - 6}px`;
}

document.addEventListener("mousedown", e => { if (pop && !pop.contains(e.target as Node)) closeTextPopover(); }, true);
document.addEventListener("keydown", e => { if (e.key === "Escape") closeTextPopover(); });
