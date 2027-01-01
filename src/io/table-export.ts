// src/io/table-export.ts
// Ansatztabelle als Word (.docx), Excel (.xlsx) und LaTeX. Gleiche Spalten und Optionen wie Kopieren und Drucken;
// Summenformeln mit tiefgestellten Ziffern.
import { zip } from "./zip";

export interface ExportCells { head: string[]; rows: string[][]; numeric: boolean[]; keys: string[] }
export interface TableDoc {
    title: string; date: string; notes: string;
    cells: ExportCells; vertical: boolean;
    scheme?: { png: Buffer; widthMm: number; heightMm: number } | null;   // nur Word
}

// --- Gemeinsam: Zellen (vertikal: eine Spalte pro Verbindung) und Formeln ---
interface Cell { v: string; head: boolean; num: boolean; formula: boolean }
function grid(d: TableDoc): Cell[][] {
    const c = d.cells, isF = (i: number) => c.keys[i] === "formula";
    if (d.vertical) return c.head.map((h, i) => [
        { v: h, head: true, num: false, formula: false },
        ...c.rows.map(r => ({ v: r[i], head: false, num: c.numeric[i], formula: isF(i) }))]);
    return [c.head.map(h => ({ v: h, head: true, num: false, formula: false })),
            ...c.rows.map(r => r.map((v, i) => ({ v, head: false, num: c.numeric[i], formula: isF(i) })))];
}

// "C9H9NO4" → C, 9 (tief), H, 9 (tief) …; Ladung am Ende hoch
type Run = { t: string; pos?: "sub" | "sup" };
function formulaRuns(s: string): Run[] {
    const m = s.match(/^(.*?)(\d*[+\-−])$/);
    const body = m ? m[1] : s, charge = m ? m[2] : "";
    const out: Run[] = body.split(/(\d+)/).filter(Boolean).map(t => /^\d+$/.test(t) ? { t, pos: "sub" as const } : { t });
    if (charge) out.push({ t: charge.replace("-", "−"), pos: "sup" });
    return out;
}
const runsOf = (c: Cell): Run[] => c.formula && c.v ? formulaRuns(c.v) : [{ t: c.v }];

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

// --- Excel ---
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

export function tableXlsx(d: TableDoc): Buffer {
    const g = grid(d);
    const rows: string[] = [];
    let r = 0;
    const strCell = (ref: string, runs: Run[], style: number) => {
        const rich = runs.length > 1 || runs.some(x => x.pos);
        const is = rich ? runs.map(x => `<r>${x.pos ? `<rPr><vertAlign val="${x.pos === "sub" ? "subscript" : "superscript"}"/></rPr>` : ""}<t xml:space="preserve">${xml(x.t)}</t></r>`).join("")
                        : `<t xml:space="preserve">${xml(runs[0]?.t ?? "")}</t>`;
        return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is>${is}</is></c>`;
    };
    const line = (cells: string[]) => { r++; rows.push(`<row r="${r}">${cells.join("")}</row>`); };
    // Titel, Datum
    line([strCell("A1", [{ t: d.title || "Reaction" }], 1)]);
    line([strCell("A2", [{ t: d.date }], 0)]);
    r++;                                                                     // Leerzeile
    for (const row of g) {
        const n = r + 1;
        line(row.map((c, ci) => {
            const ref = colName(ci) + n;
            if (c.head) return strCell(ref, [{ t: c.v }], d.vertical ? 4 : 2);
            // Zahlen bleiben Zahlen (Dezimalkomma → Punkt; Excel zeigt sie im eigenen Format)
            const v = c.v.trim().replace(",", ".");
            if (c.num && v && /^-?\d+(\.\d+)?$/.test(v)) return `<c r="${ref}"><v>${v}</v></c>`;
            return c.v ? strCell(ref, runsOf(c), c.num ? 3 : 0) : "";
        }));
    }
    if (d.notes.trim()) {
        r++;
        line([strCell(`A${r + 1}`, [{ t: "Procedure" }], 4)]);
        for (const l of d.notes.trim().split(/\r?\n/)) line([strCell(`A${r + 1}`, [{ t: l }], 0)]);
    }
    const widths = (g[0] ?? []).map((_, ci) => Math.min(60, Math.max(8, ...g.map(row => (row[ci]?.v.length ?? 0) + 2))));
    const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${cols}<sheetData>${rows.join("")}</sheetData><pageMargins left="0.6" right="0.6" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    const sheetName = (d.title || "Reaction").replace(/[\[\]:*?\/\\]/g, "-").replace(/^'+|'+$/g, "").slice(0, 31) || "Reaction";
    return zip([
        { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
        { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
        { name: "xl/workbook.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
        { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
        { name: "xl/worksheets/sheet1.xml", data: sheet },
        { name: "xl/styles.xml", data: styles },
    ]);
}

// --- Word ---
const TEXT_W = 178;                                  // Textbreite in mm (A4, Ränder 16 mm wie in der Druckansicht)
const twip = (mm: number) => Math.round(mm * 1440 / 25.4);

// Spaltenbreiten in mm (Arial 9,5 pt): Inhalt ohne Umbruch; Platz übrig → an Verbindung und Notiz,
// zu breit → Verbindung und Notiz brechen um (bis 22 mm), sonst alles anteilig schmaler
function columnWidths(d: TableDoc, g: Cell[][]): number[] {
    const n = g[0].length;
    const est = (c: Cell) => c.v.length * (c.head ? 1.8 : 1.65) + 3.4;
    const nat = Array.from({ length: n }, (_, ci) => Math.max(10, ...g.map(r => r[ci] ? est(r[ci]) : 0)));
    const wraps = Array.from({ length: n }, (_, ci) => d.vertical ? ci > 0 : ["name", "note"].includes(d.cells.keys[ci]));
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const w = nat.slice(), flex = wraps.some(Boolean) ? wraps : wraps.map(() => true);
    const flexSum = sum(w.filter((_, i) => flex[i]));
    if (sum(w) < TEXT_W) {
        const extra = TEXT_W - sum(w);
        return w.map((x, i) => flex[i] ? x + extra * x / flexSum : x);
    }
    const over = sum(w) - TEXT_W, room = sum(w.map((x, i) => flex[i] ? Math.max(0, x - 22) : 0));
    if (room > 0) for (let i = 0; i < n; i++) if (flex[i]) w[i] -= Math.max(0, w[i] - 22) * Math.min(1, over / room);
    const k = Math.min(1, TEXT_W / sum(w));
    return w.map(x => x * k);
}

export function tableDocx(d: TableDoc): Buffer {
    const g = grid(d);
    const run = (x: Run, rpr = "") => {
        const pr = rpr + (x.pos ? `<w:vertAlign w:val="${x.pos === "sub" ? "subscript" : "superscript"}"/>` : "");
        return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(x.t)}</w:t></w:r>`;
    };
    const body: string[] = [];
    // Kopf: Titel links, Datum rechts, Linie darunter
    body.push(`<w:p><w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="10" w:space="3" w:color="000000"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${twip(TEXT_W)}"/></w:tabs><w:spacing w:after="200"/></w:pPr>` +
              run({ t: d.title || "Untitled" }, `<w:b/><w:sz w:val="30"/>`) + `<w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:tab/><w:t xml:space="preserve">${xml(d.date)}</w:t></w:r></w:p>`);
    // Reaktionsschema (Druckgröße, höchstens Textbreite × 95 mm)
    const rels: string[] = [`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`];
    const media: { name: string; data: Buffer }[] = [];
    if (d.scheme) {
        const k = Math.min(1, TEXT_W / d.scheme.widthMm, 95 / d.scheme.heightMm);
        const cx = Math.round(d.scheme.widthMm * k * 36000), cy = Math.round(d.scheme.heightMm * k * 36000);
        rels.push(`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/scheme.png"/>`);
        media.push({ name: "word/media/scheme.png", data: d.scheme.png });
        body.push(`<w:p><w:pPr><w:keepNext/><w:spacing w:before="60" w:after="240"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Scheme" descr="Reaction scheme"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="scheme.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
    }
    // Tabelle: Linien zwischen den Zeilen wie in der Druckansicht; vertikal als Gitter
    const nCols = g[0]?.length ?? 0;
    if (nCols) {
        const cols = columnWidths(d, g).map(twip);
        const line = (sz: number, color: string) => `w:val="single" w:sz="${sz}" w:space="0" w:color="${color}"`;
        const borders = d.vertical
            ? `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(s => `<w:${s} ${line(4, "808080")}/>`).join("")}</w:tblBorders>`
            : "";
        const rowsXml = g.map((row, ri) => {
            const headRow = !d.vertical && ri === 0;
            const tr = headRow ? `<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>` : `<w:trPr><w:cantSplit/></w:trPr>`;
            return `<w:tr>${tr}${row.map((c, ci) => {
                const tcB = d.vertical ? "" : `<w:tcBorders><w:bottom ${c.head ? line(8, "000000") : line(4, "999999")}/></w:tcBorders>`;
                const rpr = (c.head ? "<w:b/>" : "") + `<w:sz w:val="19"/>`;
                return `<w:tc><w:tcPr><w:tcW w:w="${cols[ci]}" w:type="dxa"/>${tcB}${c.num ? "<w:noWrap/>" : ""}</w:tcPr>` +
                       `<w:p><w:pPr><w:spacing w:before="40" w:after="40"/><w:jc w:val="${c.num && !c.head ? "right" : "left"}"/></w:pPr>` +
                       runsOf(c).map(x => run(x, rpr)).join("") + `</w:p></w:tc>`;
            }).join("")}</w:tr>`;
        }).join("");
        body.push(`<w:tbl><w:tblPr><w:tblW w:w="${cols.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${borders}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="85" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="0000"/></w:tblPr>` +
                  `<w:tblGrid>${cols.map(w => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rowsXml}</w:tbl>`);
    }
    // Durchführung
    if (d.notes.trim()) {
        body.push(`<w:p><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="80"/></w:pPr>${run({ t: "Procedure" }, `<w:b/><w:sz w:val="22"/>`)}</w:p>`);
        for (const l of d.notes.trim().split(/\r?\n/)) body.push(`<w:p><w:pPr><w:spacing w:after="60" w:line="300" w:lineRule="auto"/></w:pPr>${l ? run({ t: l }) : ""}</w:p>`);
    } else body.push(`<w:p/>`);
    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${twip(15)}" w:right="${twip(16)}" w:bottom="${twip(15)}" w:left="${twip(16)}" w:header="425" w:footer="425" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;
    return zip([
        { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>` },
        { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>` },
        { name: "word/document.xml", data: doc },
        { name: "word/styles.xml", data: styles },
        { name: "word/_rels/document.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>` },
        ...media,
    ]);
}

// --- LaTeX: tabular in einer table-Umgebung, ohne zusätzliche Pakete ---
const GREEK: Record<string, string> = {
    "α": "\\alpha", "β": "\\beta", "γ": "\\gamma", "δ": "\\delta", "ε": "\\varepsilon", "η": "\\eta", "κ": "\\kappa",
    "λ": "\\lambda", "μ": "\\mu", "µ": "\\mu", "ν": "\\nu", "π": "\\pi", "ρ": "\\rho", "σ": "\\sigma", "τ": "\\tau",
    "φ": "\\varphi", "χ": "\\chi", "ω": "\\omega", "Δ": "\\Delta", "Σ": "\\Sigma", "Ω": "\\Omega",
};
export function texEscape(s: string): string {
    return s.replace(/[\\{}&%$#_~^]/g, ch => ({ "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" } as Record<string, string>)[ch] ?? "\\" + ch)
        .replace(/[αβγδεηκλμµνπρστφχωΔΣΩ]/g, ch => `$${GREEK[ch]}$`)
        .replace(/−/g, "$-$").replace(/–/g, "--").replace(/—/g, "---").replace(/°/g, "$^\\circ$").replace(/×/g, "$\\times$")
        .replace(/±/g, "$\\pm$").replace(/</g, "$<$").replace(/>/g, "$>$").replace(/\|/g, "$|$").replace(/≤/g, "$\\le$").replace(/≥/g, "$\\ge$").replace(/→/g, "$\\rightarrow$").replace(/·/g, "$\\cdot$").replace(/[“”]/g, "\"").replace(/\u00a0/g, "~")
        // tiefgestellte Ziffern (PPh₃, C₁₈H₄₀) für pdflatex
        .replace(/[₀-₉]+/g, d => `\\textsubscript{${[...d].map(c => c.charCodeAt(0) - 0x2080).join("")}}`);
}
const texRuns = (c: Cell) => runsOf(c).map(x => x.pos === "sub" ? `\\textsubscript{${texEscape(x.t)}}` : x.pos === "sup" ? `\\textsuperscript{${texEscape(x.t)}}` : texEscape(x.t)).join("");
// Größen kursiv: "n (mmol)" → "$n$ (mmol)"
const texHead = (s: string) => {
    const m = s.match(/^(M|n|m|V|c|ρ) \((.*)\)$/);
    return m ? `$${m[1] === "ρ" ? "\\rho" : m[1]}$ (${texEscape(m[2])})` : texEscape(s);
};

export function tableLatex(d: TableDoc): string {
    const g = grid(d), n = g[0]?.length ?? 0;
    // Notizen umbrechen, damit die Tabelle in die Textbreite passt
    const spec = d.vertical ? "l" + "c".repeat(Math.max(0, n - 1))
        : d.cells.numeric.map((x, i) => x ? "r" : d.cells.keys[i] === "note" ? "p{3cm}" : "l").join("");
    const row = (cells: Cell[]) => "    " + cells.map(c => c.head ? texHead(c.v) : texRuns(c)).join(" & ") + " \\\\";
    const lines = [
        `% ${d.title || "Reaction"} (${d.date}) – reaction table from Chemable.`,
        `% \\input{} this file; it needs no extra packages.`,
        `% Too wide? Leave out columns (Copy ▾ in Chemable) or wrap the tabular in \\resizebox{\\textwidth}{!}{...} (graphicx).`,
        `\\begin{table}[htbp]`,
        `  \\centering`,
        `  \\small`,
        `  \\setlength{\\tabcolsep}{4pt}`,
        `  \\caption{${texEscape(d.title || "Reaction")} (${texEscape(d.date)})}`,
        `  \\begin{tabular}{${spec}}`,
        `    \\hline`,
    ];
    if (d.vertical) { for (const r of g) lines.push(row(r)); }
    else { lines.push(row(g[0] ?? []), "    \\hline"); for (const r of g.slice(1)) lines.push(row(r)); }
    lines.push(`    \\hline`, `  \\end{tabular}`, `\\end{table}`);
    if (d.notes.trim()) {
        lines.push("", "\\paragraph{Procedure}");
        lines.push(...d.notes.trim().split(/\r?\n\s*\r?\n/).map(p => texEscape(p.replace(/\r?\n/g, " ").trim())).join("\n\n").split("\n"));
    }
    return lines.join("\n") + "\n";
}
