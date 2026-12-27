// src/ui/print-view.ts
// "Ready to print" für Ansatztabellen: oben links Nummer (Titel), oben rechts Datum, darunter das Reaktionsschema
// aus der verknüpften Zeichnung, die Tabelle und die Durchführung. Drucken, als PDF speichern oder kopieren.
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer, clipboard } from "electron";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { generateSVG } from "../export";
import { project } from "../io/project";
import { ReactionTable } from "../io/tables";
import { pxFor } from "../core/office-clipboard";
import { askText } from "./prompt";
import { cachedData, hasContent } from "../analytics/store";
import { allMethods, methodById } from "../analytics/methods";
import { lineHtml } from "../analytics/format";
import { compoundKey } from "../io/project";

export interface Cells { head: string[]; rows: string[][]; numeric: boolean[] }
export interface Scheme { svg: string; w: number; h: number }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

// Reaktionsschema: die verknüpfte Zeichnung (ist sie geöffnet, mit ihrem aktuellen Stand)
export function schemeFor(t: ReactionTable, tableFile: string): Scheme | null {
    const dp = t.drawing ? path.resolve(path.dirname(tableFile), t.drawing) : project.file;
    const fsz = uiState.currentFontSize;
    let svg = "";
    if (!dp || dp === project.file) svg = generateSVG(state.getAtoms(), state.getBonds(), new Set(), fsz);
    else {
        try {
            const d = JSON.parse(fs.readFileSync(dp, "utf8"));
            svg = generateSVG(d.atoms ?? [], d.bonds ?? [], new Set(), fsz, { labels: false, graphicsList: d.graphics ?? [] });
        } catch { return null; }
    }
    const m = svg.match(/<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/);
    return svg && m ? { svg, w: parseFloat(m[1]), h: parseFloat(m[2]) } : null;
}

// Schriftgröße im Druck etwa 9 pt, unabhängig vom Zoom der Zeichnung
const schemeScale = () => Math.min(1, 12 / (uiState.currentFontSize || 16));

export function formatDate(iso: string): string {
    const d = new Date(iso + "T00:00");
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function tableHtml(c: Cells, forWord = false): string {
    const cell = (tag: string, v: string, i: number) => {
        const align = c.numeric[i] ? "right" : "left";
        const st = forWord ? ` style="text-align:${align};padding:2px 6px;border-bottom:${tag === "th" ? "1pt solid #000" : "0.5pt solid #999"};"` : ` class="${align}"`;
        return `<${tag}${st}>${esc(v)}</${tag}>`;
    };
    return `<table${forWord ? ' style="border-collapse:collapse;font-size:9.5pt;"' : ""}><thead><tr>${c.head.map((h, i) => cell("th", h, i)).join("")}</tr></thead>` +
           `<tbody>${c.rows.map(r => `<tr>${r.map((v, i) => cell("td", v, i)).join("")}</tr>`).join("")}</tbody></table>`;
}

// Eigener Block rechts neben der Durchführung: Felder zum Ausfüllen (Reaktionszeit, Rf, Säule …),
// einmal festgelegt (eine Zeile pro Feld), gilt für alle Ausdrucke
const FIELDS_KEY = "chemable-print-fields";
export const printFields = (): string[] => (localStorage.getItem(FIELDS_KEY) ?? "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
export const setPrintFields = (lines: string) => localStorage.setItem(FIELDS_KEY, lines.trim());

// "Rf", "Rf (eluent)", "mp", "[α]D", "HRMS" … → SI-Zeile des ersten Produkts für diese Methode (sonst null)
const ALIAS: Record<string, string> = { rf: "rf", "r f": "rf", mp: "mp", "m.p.": "mp", "[α]": "rotation", "[a]": "rotation", "[α]d": "rotation", sr: "rotation", "α": "rotation" };
function productValue(t: ReactionTable, field: string): string | null {
    const prod = t.rows.find(r => r.role === "product" && r.name.trim());
    if (!prod) return null;
    const norm = field.toLowerCase().replace(/\(.*?\)|:/g, "").trim();
    const m = ALIAS[norm] ? methodById(ALIAS[norm]) : allMethods().find(q => q.label.toLowerCase() === norm || q.id === norm);
    if (!m) return null;
    const d = cachedData().find(x => compoundKey(x.compound) === compoundKey(prod.name));
    const e = d?.entries.find(q => q.method === m.id && hasContent(q));
    return e ? lineHtml(m, e, { formula: d?.formula }) || null : null;
}

export function pageHtml(t: ReactionTable, c: Cells, scheme: Scheme | null): string {
    const k = schemeScale();
    const img = scheme ? `<div class="scheme"><img src="data:image/svg+xml;base64,${b64(scheme.svg)}" style="width:${(scheme.w * k).toFixed(0)}px"></div>` : "";
    const fields = printFields();
    const proc = t.notes.trim() ? `<h2>Procedure</h2><div class="procedure">${esc(t.notes.trim())}</div>` : "";
    // Feld mit dem Namen einer Analytik-Methode (Rf, mp, [α] …): Wert des Produkts, falls schon eingetragen
    const filled = (f: string) => { const v = productValue(t, f); return v ? `<div class="field filled">${v}</div>` : null; };
    const side = fields.length ? `<aside class="fields">${fields.map(f => filled(f) ?? `<div class="field"><span>${esc(f)}</span><i></i></div>`).join("")}</aside>` : "";
    const notes = side ? `<div class="proc-row"><div class="proc">${proc || "<h2>Procedure</h2>"}</div>${side}</div>` : proc;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(t.title || "Reaction")}</title><style>
@page { size: A4; margin: 15mm 16mm; }
html, body { margin: 0; background: #fff; }
body { font-family: "Segoe UI", Arial, Helvetica, sans-serif; font-size: 10.5pt; color: #000; }
header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1.2pt solid #000; padding-bottom: 3pt; margin-bottom: 10pt; }
h1 { font-size: 15pt; margin: 0; }
.date { font-size: 11pt; }
.scheme { text-align: center; margin: 4pt 0 12pt; }
.scheme img { max-width: 100%; max-height: 95mm; height: auto; }
table { border-collapse: collapse; width: 100%; font-size: 9.5pt; page-break-inside: avoid; }
th, td { padding: 2.5pt 5pt; border-bottom: 0.5pt solid #999; }
th { border-bottom: 1pt solid #000; font-weight: 600; white-space: nowrap; }
.right { text-align: right; white-space: nowrap; } .left { text-align: left; }
h2 { font-size: 11pt; margin: 14pt 0 4pt; }
.procedure { white-space: pre-wrap; line-height: 1.45; }
.proc-row { display: flex; gap: 8mm; align-items: flex-start; page-break-inside: avoid; }
.proc { flex: 1; min-width: 0; }
.fields { width: 62mm; flex: none; margin-top: 14pt; border: 0.6pt solid #999; border-radius: 2pt; padding: 3pt 6pt 5pt; }
.field { display: flex; align-items: flex-end; gap: 4pt; height: 22pt; font-size: 9.5pt; }
.field span { white-space: nowrap; }
.field i { flex: 1; border-bottom: 0.5pt solid #777; height: 1pt; margin-bottom: 3pt; }
.field.filled { display: block; height: auto; min-height: 22pt; padding-top: 8pt; box-sizing: border-box; line-height: 1.3; }
</style></head><body>
<header><h1>${esc(t.title || "Untitled")}</h1><span class="date">${esc(formatDate(t.date))}</span></header>
${img}
${tableHtml(c)}
${notes}
</body></html>`;
}

// SVG → PNG (für Word, das eingebettete SVG-Daten oft nicht annimmt)
export async function svgToPng(s: Scheme, scale: number): Promise<string> {
    const im = new Image();
    im.src = "data:image/svg+xml;base64," + b64(s.svg);
    await im.decode();
    const cv = document.createElement("canvas");
    cv.width = Math.ceil(s.w * scale); cv.height = Math.ceil(s.h * scale);
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(im, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/png");
}

// Schema als PNG in Druckgröße (für Word-Export)
export async function schemeImage(s: Scheme): Promise<{ png: Buffer; widthMm: number; heightMm: number }> {
    const k = schemeScale(), w = s.w * k, h = s.h * k;
    const url = await svgToPng(s, pxFor(w, h) * k);
    return { png: Buffer.from(url.split(",")[1], "base64"), widthMm: w * 25.4 / 96, heightMm: h * 25.4 / 96 };
}

export async function copyPage(t: ReactionTable, c: Cells, scheme: Scheme | null) {
    const k = schemeScale();
    const img = scheme ? `<p style="text-align:center;"><img src="${await svgToPng(scheme, pxFor(scheme.w * k, scheme.h * k) * k)}" width="${Math.round(scheme.w * k)}" height="${Math.round(scheme.h * k)}"></p>` : "";
    const html = `<html><body><table style="width:100%;border-bottom:1pt solid #000;"><tr><td style="font-size:15pt;font-weight:bold;">${esc(t.title || "Untitled")}</td>` +
        `<td style="text-align:right;">${esc(formatDate(t.date))}</td></tr></table>${img}${tableHtml(c, true)}` +
        (t.notes.trim() ? `<p><b>Procedure</b></p><p style="white-space:pre-wrap;">${esc(t.notes.trim()).replace(/\n/g, "<br>")}</p>` : "") + `</body></html>`;
    const text = [`${t.title}\t${formatDate(t.date)}`, "", c.head.join("\t"), ...c.rows.map(r => r.join("\t")),
                  ...(t.notes.trim() ? ["", "Procedure", t.notes.trim()] : [])].join("\n");
    clipboard.write({ html, text });
}

// Vorschau mit Drucken / PDF / Kopieren
export function openPrintView(t: ReactionTable, tableFile: string, cells: Cells) {
    document.getElementById("chem-print-view")?.remove();
    const scheme = schemeFor(t, tableFile);
    const html = pageHtml(t, cells, scheme);

    const back = document.createElement("div");
    back.id = "chem-print-view";
    back.style.cssText = "position:fixed;inset:0;z-index:3000;background:rgba(40,44,52,0.55);display:flex;flex-direction:column;align-items:center;";
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;gap:8px;align-items:center;padding:10px 14px;margin-top:14px;background:#fff;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,0.25);font:13px sans-serif;";
    const info = document.createElement("span");
    info.style.cssText = "color:#666;margin-right:8px;";
    info.textContent = scheme ? "A4 · scheme from " + (t.drawing ? path.basename(t.drawing) : "the open drawing") : "A4 · no scheme (link the table to a drawing)";
    const btn = (label: string, primary: boolean, fn: () => void, tip = "") => {
        const b = document.createElement("button");
        b.textContent = label; b.title = tip;
        b.style.cssText = `padding:5px 12px;border-radius:6px;cursor:pointer;font-size:13px;border:1px solid ${primary ? "#3d6be0" : "#ccc"};background:${primary ? "#3d6be0" : "#fff"};color:${primary ? "#fff" : "#222"};`;
        b.onclick = fn; return b;
    };
    const status = document.createElement("span");
    status.style.cssText = "color:#2a7a4f;min-width:70px;";
    const close = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    bar.append(info,
        btn("Print…", true, async () => { status.textContent = ""; const r = await ipcRenderer.invoke("print-html", html, "print"); if (r && r !== "printed") alert("Printing failed: " + r); }),
        btn("Save PDF…", false, async () => {
            const p = await ipcRenderer.invoke("print-html", html, "pdf", (t.title || "Reaction").replace(/[\\/:*?"<>|]/g, "-"));
            if (p) status.textContent = "Saved ✓";
        }),
        btn("Copy", false, async () => { await copyPage(t, cells, scheme); status.textContent = "Copied ✓"; }, "Copy the whole page (for Word or LibreOffice)"),
        btn("Side fields…", false, async () => {
            const v = await askText({ title: "Fields next to the procedure", multiline: true, allowEmpty: true, value: printFields().join("\n"), ok: "Save",
                placeholder: "Reaction time\nTLC: Rf (eluent)\nColumn\nStain\nYield",
                hint: "One field per line, printed as a box with blanks to the right of the procedure on every printout. A field named after an analytics method (Rf, mp, [α], HRMS) shows the product's value once it is entered. Leave empty for none." });
            if (v === null) return;
            setPrintFields(v); close(); openPrintView(t, tableFile, cells);
        }, "Fields with blanks next to the procedure, e.g. reaction time, Rf, column conditions"),
        status, btn("Close", false, close));

    // Seite in Originalgröße (A4 bei 96 dpi), passend verkleinert
    const pageW = 794, pageH = 1123;
    const wrap = document.createElement("div");
    wrap.style.cssText = "flex:1;overflow:auto;width:100%;display:flex;justify-content:center;padding:14px 0 24px;";
    const scale = Math.min(1, (innerHeight - 110) / pageH, (innerWidth - 40) / pageW);
    const holder = document.createElement("div");
    holder.style.cssText = `width:${pageW * scale}px;height:${pageH * scale}px;flex:none;`;
    const frame = document.createElement("iframe");
    frame.style.cssText = `width:${pageW}px;height:${pageH}px;border:none;background:#fff;box-shadow:0 6px 30px rgba(0,0,0,0.35);transform:scale(${scale});transform-origin:0 0;`;
    // Vorschau mit denselben Rändern wie im Druck
    frame.srcdoc = html.replace("</style>", "body { padding: 15mm 16mm; box-sizing: border-box; }</style>");
    holder.appendChild(frame);
    wrap.appendChild(holder);
    back.append(bar, wrap);
    back.onclick = e => { if (e.target === back || e.target === wrap) close(); };
    document.body.appendChild(back);
}
