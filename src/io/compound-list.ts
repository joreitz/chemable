// src/io/compound-list.ts
// Liste der benannten Verbindungen (Projekt, sonst die offene Zeichnung): zum Kopieren nach Word/Excel und
// für die Verbindungsnummern im Word-Add-in. Der Schlüssel hängt an der Struktur (kanonischer SMILES),
// nicht am Namen – benennt man eine Verbindung um, findet Word sie trotzdem wieder.
import * as crypto from "crypto";
import { clipboard } from "electron";
import { projectCompounds, Compound } from "./project";
import { canonical } from "../chemistry/compound-match";
import { generateSVG } from "../export";
import { uiState } from "../core/ui-state";
import { svgToPng } from "../ui/print-view";

export interface CompoundEntry { key: string; name: string; formula: string; mw: number | null; compound: Compound }

const hash = (s: string) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);

export async function compoundEntries(): Promise<CompoundEntry[]> {
    const out: CompoundEntry[] = [];
    for (const c of projectCompounds()) {
        const o = c.occurrences.find(q => q.smiles) ?? c.occurrences[0];
        const can = o?.smiles ? (await canonical(o.smiles)) ?? o.smiles : null;
        out.push({ key: can ? hash(can) : "n" + hash(c.key).slice(1), name: c.name, formula: o?.formula ?? c.formulas[0] ?? "",
                   mw: o?.mw ?? null, compound: c });
    }
    return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sub = (f: string) => esc(f).replace(/(\d+)/g, "<sub>$1</sub>");

// Tabelle Nr./Name – Struktur – Formel – M; als HTML (Word, mit Bildern) und als Text (Excel)
export async function copyCompoundList(): Promise<number> {
    const list = await compoundEntries();
    const rows: string[] = [];
    for (const e of list) {
        const o = e.compound.occurrences.find(q => q.atoms.length);
        let img = "";
        if (o) {
            const svg = generateSVG(o.atoms, o.bonds, new Set(o.atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
            const m = svg.match(/<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/);
            if (m) {
                const w = parseFloat(m[1]), h = parseFloat(m[2]), k = Math.min(1, 110 / w, 80 / h) * 0.75;
                try { img = `<img src="${await svgToPng({ svg, w, h }, 3 * k)}" width="${Math.round(w * k)}" height="${Math.round(h * k)}">`; } catch { /* ohne Bild */ }
            }
        }
        const td = (v: string, right = false) => `<td style="padding:3px 8px;border-bottom:0.5pt solid #999;vertical-align:middle;${right ? "text-align:right;" : ""}">${v}</td>`;
        rows.push(`<tr>${td(`<b>${esc(e.name)}</b>`)}${td(img)}${td(sub(e.formula))}${td(e.mw != null ? e.mw.toFixed(2) : "", true)}</tr>`);
    }
    const th = (v: string) => `<th style="padding:3px 8px;border-bottom:1pt solid #000;text-align:left;">${v}</th>`;
    const html = `<table style="border-collapse:collapse;font-size:10pt;"><tr>${th("Compound")}${th("Structure")}${th("Formula")}${th("M (g/mol)")}</tr>${rows.join("")}</table>`;
    const text = ["Compound\tFormula\tM (g/mol)", ...list.map(e => `${e.name}\t${e.formula}\t${e.mw != null ? e.mw.toFixed(2) : ""}`)].join("\n");
    clipboard.write({ html, text });
    return list.length;
}
