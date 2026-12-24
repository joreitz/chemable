// src/analytics/format.ts
// Textzeile fürs SI aus Methode + Eintrag. Vorlage: {feld} setzt einen Wert ein, [ … ] ist optional
// (fällt weg, wenn ein Feld direkt darin leer ist), <i> <sup> <sub> <b> bleiben als Satz erhalten,
// \[ und \] sind eckige Klammern im Text. Tabellenfelder setzen jede Zeile mit field.row zusammen.
import { MethodDef, DataEntry, FieldDef } from "./model";
import { ionOf, eaCalcd, parseFormula, hillString } from "./mass";

type Node = { t: "text"; v: string } | { t: "field"; key: string } | { t: "opt"; nodes: Node[] };

function parse(tpl: string): Node[] {
    let i = 0;
    const seq = (inOpt: boolean): Node[] => {
        const out: Node[] = [];
        let text = "";
        const flush = () => { if (text) { out.push({ t: "text", v: text }); text = ""; } };
        while (i < tpl.length) {
            const c = tpl[i];
            if (c === "\\" && i + 1 < tpl.length) { text += tpl[i + 1]; i += 2; continue; }
            if (c === "{") {
                const j = tpl.indexOf("}", i);
                if (j > i) { flush(); out.push({ t: "field", key: tpl.slice(i + 1, j).trim() }); i = j + 1; continue; }
            }
            if (c === "[") { flush(); i++; out.push({ t: "opt", nodes: seq(true) }); continue; }
            if (c === "]" && inOpt) { i++; flush(); return out; }
            text += c; i++;
        }
        flush();
        return out;
    };
    return seq(false);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ALLOWED = /<(\/?)(i|b|sup|sub)>/g;
// Vorlagentext: erlaubte Tags behalten, alles andere maskieren
const escTemplate = (s: string) => esc(s).replace(/&lt;(\/?)(i|b|sup|sub)&gt;/g, "<$1$2>");

// --- Satz einzelner Werte ---
export function fmtSolvent(v: string): string {
    return esc(v).replace(/-d(\d+)\b/g, "-<i>d</i><sub>$1</sub>").replace(/([A-Za-z\)])(\d+)/g, "$1<sub>$2</sub>");
}
export function fmtFormula(v: string): string { return esc(v).replace(/([A-Za-z\)])(\d+)/g, "$1<sub>$2</sub>"); }
export function fmtIon(v: string): string {
    // "[M+Na]+" → [M+Na]<sup>+</sup>, "[M+2H]2+" → <sup>2+</sup>, Formeln in der Klammer tiefgestellt
    const m = /^(\[.*\])\s*(\d*[+\-−]•?)$/.exec(v.trim());
    if (!m) return esc(v);
    const inner = esc(m[1]).replace(/([A-Za-z\)])(\d+)/g, "$1<sub>$2</sub>");
    return `${inner}<sup>${m[2].replace("-", "−")}</sup>`;
}
export function fmtNucleus(v: string): string {
    const m = /^(\d+)\s*([A-Z][a-z]?)$/.exec(v.trim());
    return m ? `<sup>${m[1]}</sup>${m[2]}` : esc(v);
}
function formatOf(f: FieldDef | undefined, key: string): FieldDef["format"] {
    if (f?.format) return f.format;
    if (/^(solvent|medium)$/.test(key)) return "solvent";
    if (key === "ion") return "ion";
    if (/formula$/i.test(key)) return "formula";
    if (key === "nucleus") return "nucleus";
    return undefined;
}
function fmtValue(v: string, f: FieldDef | undefined, key: string): string {
    const fm = formatOf(f, key);
    return fm === "solvent" ? fmtSolvent(v) : fm === "formula" ? fmtFormula(v) : fm === "ion" ? fmtIon(v) : fm === "nucleus" ? fmtNucleus(v)
        : esc(v).replace(/(\d)\s*[-–]\s*(\d)/g, "$1–$2").replace(/(^|[\s(=,;])-(?=\d)/g, "$1−");
}

export interface LineContext { formula?: string }

// Werte mit berechneten Feldern ergänzt (leere auto-Felder)
export function resolvedValues(m: MethodDef, e: DataEntry, ctx: LineContext): Record<string, string | string[][]> {
    const v: Record<string, string | string[][]> = { ...e.values };
    const s = (k: string) => typeof v[k] === "string" ? (v[k] as string).trim() : "";
    for (const f of m.fields) {
        if (!f.auto || s(f.key)) continue;
        if (f.auto === "formula" && ctx.formula) { const c = parseFormula(ctx.formula); v[f.key] = c ? hillString(c) : ""; }
        if (f.auto === "ea-calcd") { const fo = s("formula") || ctx.formula || ""; v[f.key] = fo ? eaCalcd(fo) : ""; }
    }
    // HRMS: Ionenformel und berechnete Masse aus der Struktur und dem Ion
    const ionField = m.fields.find(f => f.auto === "ms-formula"), calcField = m.fields.find(f => f.auto === "ms-calcd");
    if ((ionField || calcField) && ctx.formula && s("ion")) {
        const r = ionOf(ctx.formula, s("ion"));
        if (r) {
            if (ionField && !s(ionField.key)) v[ionField.key] = r.formula;
            if (calcField && !s(calcField.key)) {
                const dec = (s("found").split(".")[1] ?? "").length || 4;
                v[calcField.key] = r.mz.toFixed(Math.max(4, dec));
            }
        }
    } else if (calcField && !s(calcField.key) && ionField && s(ionField.key) && s("ion")) {
        // Ionenformel von Hand: daraus rechnen ([M]… = die Formel selbst)
        const r = ionOf(s(ionField.key), s("ion").replace(/^\[\d*M[^\]]*\]/, "[M]"));
        if (r) v[calcField.key] = r.mz.toFixed(4);
    }
    // Kernsymbol (für "2F" in Kopplungen anderer Kerne)
    if (s("nucleus")) v.nucleusSymbol = s("nucleus").replace(/^\d+/, "");
    return v;
}

// ok: alle Felder direkt in dieser Ebene gefüllt; filled: Anzahl eingesetzter Werte (auch in inneren Teilen)
function evalNodes(nodes: Node[], get: (key: string) => string | null): { html: string; ok: boolean; filled: number } {
    let html = "", ok = true, filled = 0;
    for (const n of nodes) {
        if (n.t === "text") html += escTemplate(n.v);
        else if (n.t === "field") {
            const v = get(n.key);
            if (v == null || v === "") ok = false; else { html += v; filled++; }
        } else {
            const r = evalNodes(n.nodes, get);
            const plain = n.nodes.every(q => q.t === "text");
            if (r.ok && (r.filled > 0 || plain)) { html += r.html; filled += r.filled; }
        }
    }
    return { html, ok, filled };
}

// HTML der Zeile (ohne Schlusspunkt)
export function lineHtml(m: MethodDef, e: DataEntry, ctx: LineContext = {}): string {
    const v = resolvedValues(m, e, ctx);
    const fieldOf = (k: string) => m.fields.find(f => f.key === k);
    const scalar = (k: string): string | null => {
        const x = v[k];
        if (typeof x !== "string" || !x.trim()) return null;
        return fmtValue(x.trim(), fieldOf(k), k);
    };
    const get = (key: string): string | null => {
        const f = fieldOf(key);
        if (f?.type === "table") {
            const rows = (Array.isArray(v[key]) ? v[key] as string[][] : []).filter(r => r.some(c => c?.trim()));
            if (!rows.length) return null;
            const tpl = parse(f.row ?? (f.columns ?? []).map(c => `{${c.key}}`).join(" "));
            const cols = f.columns ?? [];
            return rows.map(r => evalNodes(tpl, ck => {
                const ci = cols.findIndex(c => c.key === ck);
                if (ci >= 0) { const c = (r[ci] ?? "").trim(); return c ? fmtValue(c, undefined, ck) : null; }
                return scalar(ck);
            }).html).join(f.join ?? ", ");
        }
        if (f?.type === "image") return null;
        return scalar(key);
    };
    return evalNodes(parse(m.line), get).html.replace(/\s+([,.;)])/g, "$1").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
}

// Klartext (Hoch-/Tiefstellung als Unicode, wo möglich)
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "•": "•" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉" };
export function htmlToText(html: string): string {
    return html
        .replace(/<sup>(.*?)<\/sup>/g, (_w, x: string) => [...x].every(ch => SUP[ch]) ? [...x].map(ch => SUP[ch]).join("") : x)
        .replace(/<sub>(.*?)<\/sub>/g, (_w, x: string) => [...x].every(ch => SUB[ch]) ? [...x].map(ch => SUB[ch]).join("") : x)
        .replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
