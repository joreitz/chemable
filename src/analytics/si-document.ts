// src/analytics/si-document.ts
// SI-Vorlage und SI-Dokument. Die Vorlage wird einmal angeordnet (gilt für alle Verbindungen): Bausteine
// wie Überschrift, Strukturbild, Durchführung (aus der Ansatztabelle), Datenzeilen, einzelne Methode,
// freier Text, Spektren; jeweils ganze oder halbe Breite. Das Dokument setzt alle Verbindungen mit Daten
// in diese Vorlage – Drucken, PDF, Kopieren für Word.
import { readYamlFile, writeYamlFile, firstExisting } from "../io/yaml";
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer, clipboard } from "electron";
import { project, projectCompounds, projectTableFiles, compoundKey, resolveMolar, Compound } from "../io/project";
import { readTable, computeTable, procedureText, fmt, ReactionTable } from "../io/tables";
import { generateSVG } from "../export";
import { uiState } from "../core/ui-state";
import { CompoundData, DataEntry, MethodDef } from "./model";
import { allMethods, methodById } from "./methods";
import { lineHtml, htmlToText, fmtFormula, dataParagraph, LineStyle, STYLE_PRESETS, DEFAULT_ORDER, lineStyle, setLineStyle } from "./format";
import { listData, filePath } from "./store";
import { protectUnits } from "../io/typography";
import { expandPhrases } from "./si-phrases";

export type BlockKind = "title" | "structure" | "procedure" | "data" | "method" | "text" | "spectra" | "pagebreak";
export interface Block { id: string; kind: BlockKind; width: "full" | "half"; text?: string; method?: string; sep?: string; size?: number; align?: "left" | "center" }
export interface Layout { blocks: Block[]; spectraAtEnd: boolean; font: string; fontSize: number; style?: LineStyle }

const KINDS: { v: BlockKind; label: string; hint: string }[] = [
    { v: "title", label: "Heading", hint: "Text with {name}, {formula}, {mw}, {yield}, {mass}" },
    { v: "structure", label: "Structure", hint: "Picture of the structure" },
    { v: "procedure", label: "Procedure", hint: "The SI procedure of the reaction table that makes this compound, else its lab procedure (Analytics → the compound → Procedure)" },
    { v: "data", label: "Data lines", hint: "All SI lines of the compound, in the order and with the separator set above" },
    { v: "method", label: "One method", hint: "The SI line of one method only" },
    { v: "text", label: "Text", hint: "Any text with {name}, {formula}, {mw}, {smiles}, {yield}, {mass}" },
    { v: "spectra", label: "Spectra", hint: "Pictures of the attached spectra with captions" },
    { v: "pagebreak", label: "Page break", hint: "Next compound on a new page" },
];
const newBlockId = () => Math.random().toString(36).slice(2, 8);
export const DEFAULT_LAYOUT: Layout = {
    font: "Times New Roman", fontSize: 11, spectraAtEnd: true,
    blocks: [
        { id: "b1", kind: "title", width: "full", text: "<b>{name}</b>" },
        { id: "b2", kind: "structure", width: "full", size: 45, align: "left" },
        { id: "b3", kind: "procedure", width: "full" },
        { id: "b4", kind: "data", width: "full", sep: "; " },
        { id: "b5", kind: "spectra", width: "full" },
    ],
};

let layoutFile = "";
let oldLayoutFile = "";
export function initLayout(userData: string) {
    layoutFile = path.join(userData, "si-layout.yaml"); oldLayoutFile = path.join(userData, "si-layout.json");
    setLineStyle(loadLayout().style);
}
export function loadLayout(): Layout {
    try {
        const f = firstExisting(layoutFile, oldLayoutFile);
        const l = f ? readYamlFile(f) : null;
        if (Array.isArray(l?.blocks)) return { ...DEFAULT_LAYOUT, ...l };
    } catch { /* Standard */ }
    return JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
}
export function saveLayout(l: Layout) { setLineStyle(l.style); if (layoutFile) writeYamlFile(layoutFile, l, oldLayoutFile); }

function h<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag); if (style) el.style.cssText = style; if (text) el.textContent = text; return el;
}
const BTN = "padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#222;cursor:pointer;font-size:12px;white-space:nowrap;";
const BTN_P = "padding:4px 11px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;font-size:12px;white-space:nowrap;";
const INP = "padding:3px 6px;border:1px solid #d5d5d5;border-radius:5px;font-size:12px;box-sizing:border-box;";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escT = (s: string) => esc(s).replace(/&lt;(\/?)(i|b|sup|sub|u)&gt;/g, "<$1$2>").replace(/\n/g, "<br>");
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");

// --- Inhalte einer Verbindung ---
interface Ctx { name: string; formula: string; mw: number | null; smiles: string; compound?: Compound; data: CompoundData; procedure: string; yieldTxt: string; massTxt: string }

// Ein SI-Dokument fragt für jede Verbindung alle Ansatztabellen des Projekts ab. Einmal gelesen reicht:
// die Datei wird nur neu gelesen, wenn sie sich geändert hat (wie der Projektindex).
const tcache = new Map<string, { mtime: number; t: ReactionTable }>();
function cachedTable(file: string): ReactionTable | null {
    try {
        const mtime = fs.statSync(file).mtimeMs;
        const c = tcache.get(file);
        if (c?.mtime === mtime) return c.t;
        const t = readTable(file);
        tcache.set(file, { mtime, t });
        return t;
    } catch { return null; }
}

/** Alle Ansatztabellen des Projekts, die diese Verbindung als Produkt haben - die beste zuerst:
 *  die mit eigener SI-Durchführung, dann die mit Auswaage, dann nach Pfad. */
export function tablesMaking(name: string, compounds = projectCompounds()): { file: string; title: string; si: boolean; yieldPct: number | null }[] {
    const out: { file: string; title: string; si: boolean; yieldPct: number | null }[] = [];
    for (const file of projectTableFiles()) {
        const t = cachedTable(file);
        if (!t) continue;
        const prod = t.rows.find(r => r.role === "product" && compoundKey(r.name) === compoundKey(name));
        if (!prod) continue;
        const res = computeTable(t, n => resolveMolar(n, compounds));
        out.push({ file, title: t.title || path.basename(file).replace(/\.[^.]+$/, ""),
                   si: !!t.si?.trim(), yieldPct: res.get(prod.id)?.yieldPct ?? null });
    }
    return out.sort((a, b) => Number(b.si) - Number(a.si)
        || Number(b.yieldPct != null) - Number(a.yieldPct != null) || a.file.localeCompare(b.file));
}

/** Welche Tabelle liefert die Durchführung dieser Verbindung? Die gewählte, sonst die beste. */
export function procedureSource(d: CompoundData, compounds = projectCompounds()) {
    const all = tablesMaking(d.compound, compounds);
    const want = (d.procedureFrom ?? "").trim();
    const chosen = all.find(c => c.file === want || (!!project.dir && path.relative(project.dir, c.file) === want)) ?? all[0];
    return { all, chosen };
}

/** Die Durchführung fürs SI: eigene SI-Fassung der Tabelle (Stichpunkte werden zu Sätzen), sonst die
 *  Labor-Durchführung. Welche Tabelle, steht in der Analytik der Verbindung (procedureFrom). */
export function procedureFor(d: CompoundData, compounds: Compound[] = projectCompounds()): { text: string; yieldTxt: string; massTxt: string } {
    const name = d.compound;
    const file = procedureSource(d, compounds).chosen?.file;
    if (!file) return { text: "", yieldTxt: "", massTxt: "" };
    const t = cachedTable(file);
    if (!t) return { text: "", yieldTxt: "", massTxt: "" };
    const prod = t.rows.find(r => r.role === "product" && compoundKey(r.name) === compoundKey(name));
    const res = computeTable(t, n => resolveMolar(n, compounds));
    const x = prod ? res.get(prod.id) : undefined;
    const src = t.si?.trim() ? expandPhrases(t.si) : t.notes;
    const text = procedureText(t, res, false, { text: src, extra: { appearance: d.appearance ?? "" } })
        .split(/\r?\n/).filter(l => !/^\s*conditions:/i.test(l)).join("\n").trim();
    return { text, yieldTxt: x?.yieldPct != null ? `${fmt(x.yieldPct, 3)} %` : "",
             massTxt: prod?.mActual != null ? `${fmt(prod.mActual)} mg` : "" };
}

function contexts(only?: string[]): Ctx[] {
    const compounds = projectCompounds();
    const byKey = new Map(compounds.map(c => [c.key, c] as [string, Compound]));
    return listData()
        .filter(d => d.entries.some(e => !e.hidden) && (!only || only.some(n => compoundKey(n) === compoundKey(d.compound))))
        .sort((a, b) => a.compound.localeCompare(b.compound, undefined, { numeric: true }))
        .map(d => {
            const c = byKey.get(compoundKey(d.compound));
            const o = c?.occurrences.find(q => q.atoms.length) ?? c?.occurrences[0];
            const p = procedureFor(d, compounds);
            return { name: d.compound, formula: o?.formula ?? d.formula ?? "", mw: o?.mw ?? null, smiles: o?.smiles ?? d.smiles ?? "", compound: c, data: d,
                     procedure: p.text, yieldTxt: p.yieldTxt, massTxt: p.massTxt };
        });
}

function fill(tpl: string, c: Ctx): string {
    return escT(tpl).replace(/\{(name|formula|mw|smiles|yield|mass)\}/g, (_w, k: string) =>
        k === "name" ? esc(c.name) : k === "formula" ? fmtFormula(c.formula.replace(/[₀-₉]/g, ch => String(ch.charCodeAt(0) - 0x2080)))
        : k === "mw" ? (c.mw != null ? c.mw.toFixed(2) : "") : k === "smiles" ? esc(c.smiles) : k === "yield" ? esc(c.yieldTxt) : esc(c.massTxt));
}

interface Figure { src: string; caption: string; w: number; h: number }
function spectraOf(c: Ctx): Figure[] {
    const out: Figure[] = [];
    for (const e of c.data.entries.filter(q => !q.hidden)) {
        const m = methodById(e.method);
        for (const f of e.files) {
            if (!f.preview) continue;
            const p = filePath(c.data, f.preview);
            let data: Buffer; try { data = fs.readFileSync(p); } catch { continue; }
            const isSvg = p.toLowerCase().endsWith(".svg");
            const mime = isSvg ? "image/svg+xml" : p.toLowerCase().endsWith(".png") ? "image/png" : /\.jpe?g$/i.test(p) ? "image/jpeg" : "image/" + path.extname(p).slice(1);
            let w = 760, hh = 300;
            if (isSvg) { const mm = /width="([\d.]+)"[^>]*height="([\d.]+)"/.exec(data.toString("utf8").slice(0, 400)); if (mm) { w = +mm[1]; hh = +mm[2]; } }
            else if (mime === "image/png" && data.length > 24) { w = data.readUInt32BE(16) / 2; hh = data.readUInt32BE(20) / 2; }
            const head = m ? htmlToText(lineHtml(m, e, { formula: c.formula })).split(/\s+(?:δ|ν̃|m\/z|λ|g =)/)[0].replace(/:$/, "") : "Spectrum";
            out.push({ src: `data:${mime};base64,${b64(data)}`, caption: `${esc(f.caption || head)} of <b>${esc(c.name)}</b>`, w, h: hh });
        }
    }
    return out;
}

function structureImg(c: Ctx, sizeMm: number): string {
    const o = c.compound?.occurrences.find(q => q.atoms.length);
    if (!o) return "";
    const svg = generateSVG(o.atoms, o.bonds, new Set(o.atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
    const m = /width="([\d.]+)"[^>]*height="([\d.]+)"/.exec(svg);
    if (!m) return "";
    // Schrift etwa 9 pt wie in der Druckansicht, höchstens sizeMm breit
    const k = Math.min(12 / (uiState.currentFontSize || 16), sizeMm * 96 / 25.4 / +m[1]);
    return `<img src="data:image/svg+xml;base64,${b64(svg)}" style="width:${(+m[1] * k).toFixed(0)}px">`;
}

let figNo = 0, noSpectra = false;
function blockHtml(b: Block, c: Ctx, figs: { c: Ctx; f: Figure }[], atEnd: boolean): string {
    switch (b.kind) {
        case "title": return `<p class="title">${fill(b.text ?? "<b>{name}</b>", c)}</p>`;
        case "structure": return `<div class="structure" style="text-align:${b.align ?? "left"}">${structureImg(c, b.size ?? 45)}</div>`;
        case "procedure": return c.procedure ? `<p class="proc">${escT(c.procedure)}</p>` : "";
        case "text": return `<p>${fill(protectUnits(b.text ?? ""), c)}</p>`;
        case "data": {
            const p = dataParagraph(c.data.entries, { formula: c.formula });
            return p ? `<p class="data">${p}</p>` : "";
        }
        case "method": {
            const lines = c.data.entries.filter(e => !e.hidden && e.method === b.method).map(e => lineHtml(methodById(e.method)!, e, { formula: c.formula })).filter(Boolean);
            return lines.length ? `<p class="data">${lines.join("; ")}.</p>` : "";
        }
        case "spectra": {
            const fs_ = spectraOf(c);
            if (atEnd || noSpectra) { if (!noSpectra) fs_.forEach(f => figs.push({ c, f })); return ""; }
            return fs_.map(f => figureHtml(f)).join("");
        }
        case "pagebreak": return `<div class="pb"></div>`;
    }
}
function figureHtml(f: Figure): string {
    figNo++;
    // höchstens Satzspiegelbreite und etwa ein Drittel der Seitenhöhe
    const k = Math.min(1, 165 / (f.w * 25.4 / 96 * 0.85), 95 / (f.h * 25.4 / 96 * 0.85));
    const w = f.w * 25.4 / 96 * 0.85 * k;
    return `<figure><img src="${f.src}" style="width:${w.toFixed(0)}mm"><figcaption><b>Figure S${figNo}.</b> ${f.caption}.</figcaption></figure>`;
}

export function documentHtml(l: Layout, only?: string[], opts: { noSpectra?: boolean } = {}): { html: string; count: number } {
    figNo = 0; noSpectra = !!opts.noSpectra;
    const prevStyle = lineStyle(); setLineStyle(l.style);
    const figs: { c: Ctx; f: Figure }[] = [];
    const cs = contexts(only);
    const parts = cs.map(c => {
        let inner = "", half: string[] = [];
        const flushHalf = () => { if (half.length) { inner += `<div class="row">${half.map(x => `<div class="half">${x}</div>`).join("")}</div>`; half = []; } };
        for (const b of l.blocks) {
            const x = blockHtml(b, c, figs, l.spectraAtEnd);
            if (b.width === "half" && b.kind !== "pagebreak") { half.push(x); if (half.length === 2) flushHalf(); }
            else { flushHalf(); inner += x; }
        }
        flushHalf();
        return `<section class="compound">${inner}</section>`;
    });
    setLineStyle(prevStyle);
    const appendix = l.spectraAtEnd && figs.length && !noSpectra ? `<div class="pb"></div><h2>Spectra</h2>${figs.map(x => figureHtml(x.f)).join("")}` : "";
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Supporting Information</title><style>
@page { size: A4; margin: 20mm 18mm; }
html, body { margin: 0; background: #fff; }
body { font-family: "${l.font}", serif; font-size: ${l.fontSize}pt; color: #000; line-height: 1.45; }
p { margin: 0 0 6pt; text-align: justify; }
.title { margin-top: 14pt; text-align: left; }
.compound { page-break-inside: auto; }
.structure { margin: 4pt 0 6pt; }
.row { display: flex; gap: 6mm; align-items: flex-start; }
.half { flex: 1; min-width: 0; }
.pb { page-break-after: always; break-after: page; height: 0; }
h2 { font-size: ${l.fontSize + 2}pt; }
figure { margin: 8pt 0 14pt; page-break-inside: avoid; text-align: center; }
figure img { max-width: 100%; }
figcaption { font-size: ${l.fontSize - 1}pt; margin-top: 3pt; text-align: center; }
</style></head><body>${parts.join("")}${appendix}</body></html>`;
    return { html, count: cs.length };
}

// --- Vorlage bearbeiten ---
export function openLayoutEditor() {
    document.getElementById("chem-si-layout")?.remove();
    const l = loadLayout();
    const back = h("div", "position:fixed;inset:0;z-index:2600;background:rgba(30,34,42,0.45);display:flex;justify-content:center;align-items:stretch;padding:40px;box-sizing:border-box;");
    back.id = "chem-si-layout";
    const win = h("div", "flex:1;max-width:1200px;display:flex;flex-direction:column;background:#f6f7f9;border-radius:12px;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,0.3);font:13px 'Segoe UI',Arial,sans-serif;color:#222;");
    const top = h("div", "display:flex;align-items:center;gap:8px;padding:10px 14px;background:#fff;border-bottom:1px solid #e3e3e3;");
    top.appendChild(h("div", "font-size:15px;font-weight:700;margin-right:auto;", "SI style (all compounds)"));
    const status = h("span", "color:#2a7a4f;font-size:12px;");
    const close = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    const reset = h("button", BTN, "Reset"); reset.title = "Back to the standard layout";
    reset.onclick = () => { for (const k of Object.keys(l)) delete (l as any)[k]; Object.assign(l, JSON.parse(JSON.stringify(DEFAULT_LAYOUT))); draw(); };
    const save = h("button", BTN_P, "Save"); save.onclick = () => { saveLayout(l); status.textContent = "Saved ✓"; setTimeout(() => status.textContent = "", 1500); };
    const x = h("button", BTN, "×"); x.onclick = close;
    top.append(status, reset, save, x);
    const body = h("div", "flex:1;display:flex;min-height:0;");
    const left = h("div", "width:460px;flex:none;overflow:auto;padding:12px 14px;border-right:1px solid #e3e3e3;");
    const right = h("div", "flex:1;overflow:auto;padding:14px;background:#e9ebef;");
    body.append(left, right);
    win.append(top, body);
    back.appendChild(win);
    back.onmousedown = e => { if (e.target === back) close(); };
    document.body.appendChild(back);

    const frame = h("iframe", "width:794px;min-height:1000px;border:none;background:#fff;box-shadow:0 4px 18px rgba(0,0,0,0.2);display:block;margin:0 auto;");
    right.appendChild(frame);
    const preview = () => {
        frame.style.zoom = String(Math.min(1, Math.max(0.4, (right.clientWidth - 30) / 794)));
        const first = contexts()[0];
        const { html, count } = documentHtml(l, first ? [first.name] : []);
        frame.srcdoc = count ? html.replace("</style>", "body { padding: 20mm 18mm; box-sizing: border-box; }</style>")
            : `<p style="font:14px sans-serif;color:#777;padding:30px">Add analytical data to a compound to see the preview.</p>`;
    };

    function draw() {
        left.innerHTML = "";
        left.appendChild(styleSection());
        left.appendChild(h("div", "font-weight:700;margin:14px 0 4px;", "Layout"));
        left.appendChild(h("div", "color:#666;margin-bottom:10px;", "Every compound follows this layout. Two half-width parts in a row sit side by side."));
        const opts = h("div", "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px;");
        const font = h("input", INP + "width:150px;"); font.value = l.font; font.oninput = () => { l.font = font.value || "Times New Roman"; preview(); };
        const size = h("input", INP + "width:50px;"); size.type = "number"; size.value = String(l.fontSize); size.oninput = () => { l.fontSize = +size.value || 11; preview(); };
        const atEnd = h("input"); atEnd.type = "checkbox"; atEnd.checked = l.spectraAtEnd; atEnd.onchange = () => { l.spectraAtEnd = atEnd.checked; preview(); };
        const lab = (t: string, el: HTMLElement) => { const w = h("label", "display:flex;align-items:center;gap:4px;font-size:12px;"); w.append(document.createTextNode(t), el); return w; };
        opts.append(lab("Font", font), lab("Size (pt)", size), lab("Spectra at the end", atEnd));
        left.appendChild(opts);
        l.blocks.forEach((b, i) => left.appendChild(blockRow(b, i)));
        const add = h("button", BTN_P, "+ Part");
        add.onclick = () => { l.blocks.push({ id: newBlockId(), kind: "text", width: "full", text: "" }); draw(); };
        left.appendChild(add);
        preview();
    }
    // Stil der Datenzeilen: Vorlage wählen, einzelne Regeln anpassen, Reihenfolge der Methoden
    function styleSection(): HTMLElement {
        const st: LineStyle = l.style = { ...lineStyle(), ...(l.style ?? {}) };
        if (!st.order?.length) st.order = [...DEFAULT_ORDER];
        const box = h("div", "");
        const head = h("div", "display:flex;align-items:center;gap:8px;margin-bottom:6px;");
        head.appendChild(h("div", "font-weight:700;margin-right:auto;", "Data lines"));
        const preset = h("select", INP);
        const custom = h("option"); custom.value = ""; custom.textContent = "Custom"; preset.appendChild(custom);
        for (const p of STYLE_PRESETS) { const o = h("option"); o.value = p.id; o.textContent = p.label; preset.appendChild(o); }
        // gleich einer Vorlage? (Reihenfolge nur der Methoden, die beide kennen)
        const same = (p: LineStyle, x: LineStyle) => (["decimal", "nmrHyphen", "deltaEq", "colon", "assignments", "sep"] as const).every(k => p[k] === x[k])
            && x.order.filter(id => p.order.includes(id)).join() === p.order.filter(id => x.order.includes(id)).join();
        preset.value = STYLE_PRESETS.find(p => same(p.style, st))?.id ?? "";
        preset.onchange = () => { const p = STYLE_PRESETS.find(q => q.id === preset.value); if (p) { l.style = { ...p.style, order: [...p.style.order], ionFormula: l.style?.ionFormula, hzEach: l.style?.hzEach }; draw(); } };
        head.append(h("span", "font-size:12px;color:#666;", "Preset"), preset);
        box.appendChild(head);
        const grid = h("div", "display:grid;grid-template-columns:auto 1fr;gap:5px 10px;align-items:center;font-size:12px;");
        const sel = (label: string, opts: [string, string][], get: () => string, set: (v: string) => void) => {
            const s = h("select", INP);
            for (const [v, t] of opts) { const o = h("option"); o.value = v; o.textContent = t; s.appendChild(o); }
            s.value = get(); s.onchange = () => { set(s.value); preset.value = STYLE_PRESETS.find(p => same(p.style, st))?.id ?? ""; preview(); };
            grid.append(h("span", "color:#555;", label), s);
        };
        sel("Decimals", [[".", "7.26"], [",", "7,26"]], () => st.decimal, v => st.decimal = v as LineStyle["decimal"]);
        sel("NMR heading", [["0", "¹H NMR (400 MHz, CDCl₃) δ 7.26"], ["1", "¹H-NMR (400 MHz, CDCl₃): δ = 7.26"]],
            () => st.nmrHyphen && st.colon && st.deltaEq ? "1" : "0", v => { st.nmrHyphen = st.colon = st.deltaEq = v === "1"; });
        sel("Assignments", [["1", "include"], ["0", "leave out"]], () => st.assignments ? "1" : "0", v => st.assignments = v === "1");
        sel("Couplings", [["0", "J = 8.0, 2.0 Hz"], ["1", "J = 8.0 Hz, 2.0 Hz"]], () => st.hzEach ? "1" : "0", v => st.hzEach = v === "1");
        sel("HRMS ion formula", [["merged", "C₃H₇O [M+H]⁺"], ["adduct", "C₃H₆OH [M+H]⁺ (formula + adduct)"]],
            () => st.ionFormula ?? "merged", v => st.ionFormula = v as LineStyle["ionFormula"]);
        sel("Between methods", [["; ", "separated by ;"], [". ", "separated by ."], ["<br>", "one per line"]], () => st.sep, v => st.sep = v);
        box.appendChild(grid);
        // Reihenfolge: Liste mit ↑, eingeklappt
        const det = h("details", "margin-top:8px;font-size:12px;");
        const sum = h("summary", "cursor:pointer;color:#555;", "Order of methods");
        det.appendChild(sum);
        const ol = h("div", "display:flex;flex-direction:column;gap:2px;margin-top:5px;");
        const known = allMethods().map(m => m.id);
        const order = [...st.order.filter(id => known.includes(id)), ...known.filter(id => !st.order.includes(id))];
        st.order = order;
        const drawOrder = () => {
            ol.innerHTML = "";
            st.order.forEach((id, i) => {
                const r = h("div", "display:flex;align-items:center;gap:6px;padding:1px 4px;border-radius:4px;background:#fff;");
                r.appendChild(h("span", "flex:1;", methodById(id)?.label ?? id));
                const up = h("a", `cursor:pointer;color:${i ? "#2a62d4" : "#ccc"};`, "↑"); up.title = "Move up";
                up.onclick = () => { if (!i) return; [st.order[i - 1], st.order[i]] = [st.order[i], st.order[i - 1]]; preset.value = STYLE_PRESETS.find(p => same(p.style, st))?.id ?? ""; drawOrder(); preview(); };
                r.appendChild(up);
                ol.appendChild(r);
            });
        };
        drawOrder();
        det.appendChild(ol);
        box.appendChild(det);
        return box;
    }
    function blockRow(b: Block, i: number): HTMLElement {
        const box = h("div", "background:#fff;border:1px solid #e1e4ea;border-radius:8px;padding:7px 9px;margin-bottom:6px;");
        const r = h("div", "display:flex;gap:6px;align-items:center;");
        const kind = h("select", INP + "width:130px;");
        for (const k of KINDS) { const o = h("option"); o.value = k.v; o.textContent = k.label; kind.appendChild(o); }
        kind.value = b.kind; kind.title = KINDS.find(k => k.v === b.kind)?.hint ?? "";
        kind.onchange = () => { b.kind = kind.value as BlockKind; if (b.kind === "method" && !b.method) b.method = allMethods()[0]?.id; draw(); };
        const width = h("select", INP + "width:90px;");
        for (const [v, t] of [["full", "Full width"], ["half", "Half width"]]) { const o = h("option"); o.value = v; o.textContent = t; width.appendChild(o); }
        width.value = b.width; width.onchange = () => { b.width = width.value as Block["width"]; preview(); };
        const up = h("button", BTN, "↑"); up.disabled = i === 0; up.onclick = () => { [l.blocks[i - 1], l.blocks[i]] = [l.blocks[i], l.blocks[i - 1]]; draw(); };
        const dn = h("button", BTN, "↓"); dn.disabled = i === l.blocks.length - 1; dn.onclick = () => { [l.blocks[i + 1], l.blocks[i]] = [l.blocks[i], l.blocks[i + 1]]; draw(); };
        const rm = h("button", BTN, "×"); rm.onclick = () => { l.blocks.splice(i, 1); draw(); };
        r.append(kind, b.kind !== "pagebreak" ? width : h("span"), h("span", "flex:1;"), up, dn, rm);
        box.appendChild(r);
        const extra = h("div", "display:flex;gap:6px;align-items:center;margin-top:5px;font-size:11.5px;color:#666;");
        if (b.kind === "title" || b.kind === "text") {
            const t = h("input", INP + "flex:1;font-family:monospace;"); t.value = b.text ?? ""; t.placeholder = b.kind === "title" ? "<b>{name}</b>" : "Prepared according to GP1 from {name} …";
            t.oninput = () => { b.text = t.value; preview(); };
            extra.append(t);
        } else if (b.kind === "method") {
            const s = h("select", INP + "flex:1;");
            for (const m of allMethods()) { const o = h("option"); o.value = m.id; o.textContent = m.label; s.appendChild(o); }
            s.value = b.method ?? ""; s.onchange = () => { b.method = s.value; preview(); };
            extra.append(s);
        } else if (b.kind === "structure") {
            const sz = h("input", INP + "width:56px;"); sz.type = "number"; sz.value = String(b.size ?? 45);
            sz.oninput = () => { b.size = +sz.value || 45; preview(); };
            const al = h("select", INP);
            for (const [v, t] of [["left", "left"], ["center", "centered"]]) { const o = h("option"); o.value = v; o.textContent = t; al.appendChild(o); }
            al.value = b.align ?? "left"; al.onchange = () => { b.align = al.value as Block["align"]; preview(); };
            extra.append(document.createTextNode("max. width (mm)"), sz, al);
        } else extra.append(document.createTextNode(KINDS.find(k => k.v === b.kind)?.hint ?? ""));
        box.appendChild(extra);
        return box;
    }
    draw();
}

// --- Dokument: Vorschau, Drucken, PDF, Kopieren ---
async function svgDataToPng(src: string): Promise<string> {
    const im = new Image(); im.src = src; await im.decode();
    const cv = document.createElement("canvas"); cv.width = im.naturalWidth * 2; cv.height = im.naturalHeight * 2;
    const ctx = cv.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(im, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/png");
}

// Word nimmt eingebettete SVG-Bilder oft nicht an: als PNG
async function copyForWord(html: string) {
    let out = html;
    for (const m of [...html.matchAll(/src="(data:image\/svg\+xml;base64,[^"]+)"/g)]) {
        try { out = out.replace(m[1], await svgDataToPng(m[1])); } catch { /* Bild bleibt SVG */ }
    }
    clipboard.write({ html: out, text: htmlToText(out.replace(/<head>[\s\S]*?<\/head>/, "").replace(/<br>/g, "\n").replace(/<\/(p|figure|h2)>/g, "\n")).trim() });
}
// Block einer Verbindung (Vorlage ohne Spektren) für die Arbeit kopieren
export async function copyCompoundBlock(name: string): Promise<boolean> {
    const { html, count } = documentHtml(loadLayout(), [name], { noSpectra: true });
    if (!count) return false;
    await copyForWord(html.replace(/\.title \{ margin-top: 14pt;/, ".title { margin-top: 0;"));
    return true;
}

export function openSiDocument(only?: string[]) {
    document.getElementById("chem-si-doc")?.remove();
    const { html, count } = documentHtml(loadLayout(), only);
    if (!count) { alert("No compound has analytical data yet. Add data in Analytics first."); return; }
    const back = h("div", "position:fixed;inset:0;z-index:2650;background:rgba(40,44,52,0.55);display:flex;flex-direction:column;align-items:center;");
    back.id = "chem-si-doc";
    const bar = h("div", "display:flex;gap:8px;align-items:center;padding:10px 14px;margin-top:14px;background:#fff;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,0.25);font:13px sans-serif;");
    const status = h("span", "color:#2a7a4f;min-width:70px;");
    const close = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    const b = (t: string, p: boolean, fn: () => void, tip = "") => { const x = h("button", p ? BTN_P : BTN, t); x.title = tip; x.onclick = fn; return x; };
    bar.append(h("span", "color:#666;margin-right:6px;", `SI · ${count} compound${count === 1 ? "" : "s"}`),
        b("Print…", true, async () => { const r = await ipcRenderer.invoke("print-html", html, "print"); if (r && r !== "printed") alert("Printing failed: " + r); }),
        b("Save PDF…", false, async () => { const p = await ipcRenderer.invoke("print-html", html, "pdf", "Supporting Information"); if (p) status.textContent = "Saved ✓"; }),
        b("Copy for Word", false, async () => { status.textContent = "…"; await copyForWord(html); status.textContent = "Copied ✓"; }, "Paste into Word or LibreOffice"),
        b("Style…", false, () => { close(); openLayoutEditor(); }),
        status, b("Close", false, close));
    const wrap = h("div", "flex:1;overflow:auto;width:100%;display:flex;justify-content:center;padding:14px 0 24px;");
    const frame = h("iframe", "width:794px;border:none;background:#fff;box-shadow:0 6px 30px rgba(0,0,0,0.35);");
    frame.srcdoc = html.replace("</style>", "body { padding: 20mm 18mm; box-sizing: border-box; }</style>");
    frame.onload = () => { try { frame.style.height = (frame.contentDocument!.body.scrollHeight + 40) + "px"; } catch { frame.style.height = "1200px"; } };
    wrap.appendChild(frame);
    back.append(bar, wrap);
    back.onclick = e => { if (e.target === back || e.target === wrap) close(); };
    document.body.appendChild(back);
}

export type { DataEntry, MethodDef };
