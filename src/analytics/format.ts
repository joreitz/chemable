// src/analytics/format.ts
// Textzeile fürs SI aus Methode + Eintrag. Vorlage: {feld} setzt einen Wert ein, [ … ] ist optional
// (fällt weg, wenn ein Feld direkt darin leer ist), <i> <sup> <sub> <b> bleiben als Satz erhalten,
// \[ und \] sind eckige Klammern im Text. Tabellenfelder setzen jede Zeile mit field.row zusammen.
import { MethodDef, DataEntry, FieldDef } from "./model";
import { ionOf, eaCalcd, parseFormula, hillString, adductFormula } from "./mass";
import { methodById } from "./methods";
import { tidyNmrCells } from "./parse-text";
import { protectLine } from "../io/typography";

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
// Laufmittel (Rf): Standard-System für reine Verhältnisse ("10:1" → "CyH/EtOAc 10:1") und eigene Kürzel
// ("ep 20:1" → "pentane/Et2O 20:1"). Gespeichert in localStorage, bearbeitet in der Rf-Karte.
export interface EluentSettings { base: string; abbr: Record<string, string> }
const ELUENT_KEY = "chemable-eluents";
export function eluentSettings(): EluentSettings {
    try { const x = JSON.parse(localStorage.getItem(ELUENT_KEY) ?? "{}"); return { base: x.base ?? "", abbr: x.abbr ?? {} }; }
    catch { return { base: "", abbr: {} }; }
}
export function setEluentSettings(e: EluentSettings) { localStorage.setItem(ELUENT_KEY, JSON.stringify(e)); }
export function expandEluent(v: string, st = eluentSettings()): string {
    const t = v.trim();
    if (!t) return t;
    const m = /^(\S+)(\s+.*)?$/.exec(t)!;
    const hit = Object.entries(st.abbr).find(([k]) => k.toLowerCase() === m[1].toLowerCase());
    if (hit) return hit[1] + (m[2] ?? "");
    if (st.base && /^[\d.,]+\s*[:/]\s*[\d.,]+(\s*[:/]\s*[\d.,]+)*$/.test(t)) return `${st.base} ${t}`;
    return t;
}

function fmtValue(v: string, f: FieldDef | undefined, key: string): string {
    if (key === "eluent") {
        // Formeln im Laufmittel tiefstellen (Et2O, CH2Cl2), das Verhältnis am Ende nicht
        const m = /^(.*?)(\s*[\d.,]+(?:\s*[:/]\s*[\d.,]+)+\s*)?$/.exec(expandEluent(v))!;
        return esc(m[1]).replace(/([A-Za-z\)])(\d+)/g, "$1<sub>$2</sub>") + esc(m[2] ?? "");
    }
    const fm = formatOf(f, key);
    return fm === "solvent" ? fmtSolvent(v) : fm === "formula" ? fmtFormula(v) : fm === "ion" ? fmtIon(v) : fm === "nucleus" ? fmtNucleus(v)
        : esc(v).replace(/(\d)\s*[-–]\s*(\d)/g, "$1–$2").replace(/(^|[\s(=,;])-(?=\d)/g, "$1−");
}

// Zuordnung als reine Nummern ("2, 3, 4", "6'") → "H-2, H-3, H-4" (¹H) bzw. "C-2 …" (¹³C); alles andere bleibt
function fmtAssign(s: string, method: string): string {
    const pre = method === "nmr-1h" ? "H" : method === "nmr-13c" ? "C" : null;
    if (!pre || !/^\d+[a-z]?['′″]*(?:\s*,\s*\d+[a-z]?['′″]*)*$/.test(s.trim())) return s;
    return s.trim().split(/\s*,\s*/).map(x => `${pre}-${x}`).join(", ");
}
// Kopplungen mit Angabe der Kerne: "3J2,3 = 7.2", "3J(2-3) 7.2", "4J = 1.5" → ³J₂,₃ = 7.2 (Hz hängt die Vorlage an)
function fmtCoupling(s: string): string {
    if (!/\dJ/.test(s.replace(/\s+/g, ""))) return s;
    // Kerne auch mit Strich und E/Z: "3 J5, 6E", "3J1', 2", "2J6E,6Z"
    return s.replace(/(?<![\w.])(\d)\s*J\s*(?:\(\s*)?([A-Za-z]{0,2}\d+[A-Za-z]?['′’]*\s*[,–-]\s*[A-Za-z]{0,2}\d+[A-Za-z]?['′’]*)?(?:\s*\))?\s*(?:=\s*)?/g,
        (_w, n: string, sub?: string) => `<sup>${n}</sup><i>J</i>${sub ? `<sub>${sub.replace(/\s+/g, "").replace(/[–-]/, ",")}</sub>` : ""} = `)
        .replace(/ = (?=$|[,;])/g, "");
}

// "Hz" hinter jede Kopplung außer der letzten (dort steht es in der Vorlage). Mit Angabe der Kerne immer, sonst nach Stil
function hzEach(s: string, always: boolean): string {
    const list = /^\d+\.\d+(,\d+\.\d+)+$/.test(s) ? s.split(",") : s.split(/\s*;\s*|,\s+/);
    const parts = list.map(x => x.replace(/\s*Hz\s*$/, "").trim()).filter(Boolean);
    if (!always && !/<i>J<\/i>/.test(s)) return parts.join(style.decimal === "," ? "; " : ", ");
    return parts.join(style.decimal === "," ? " Hz; " : " Hz, ");
}

export interface LineContext { formula?: string }

// --- Stil (gilt für alle Zeilen; wird im Stil-Editor eingestellt, siehe si-document.ts) ---
export interface LineStyle {
    decimal: "." | ",";          // Dezimaltrennzeichen
    nmrHyphen: boolean;          // "¹H-NMR" statt "¹H NMR"
    deltaEq: boolean;            // "δ = 7.26" statt "δ 7.26"
    colon: boolean;              // "¹H NMR (400 MHz, CDCl₃): δ …"
    assignments: boolean;        // Zuordnungen aus den Tabellen mit ausgeben
    sep: string;                 // zwischen den Methoden: "; ", ". " oder "<br>"
    order: string[];             // Reihenfolge der Methoden (ids); nicht genannte danach, wie eingegeben
    ionFormula?: "merged" | "adduct";   // HRMS: "C3H7O" oder "C3H6OH" für [M+H]+
    hzEach?: boolean;            // "J = 8.0 Hz, 2.0 Hz" statt "J = 8.0, 2.0 Hz"
}
export const DEFAULT_ORDER = ["rf", "mp", "rotation", "nmr-1h", "nmr-13c", "nmr-x", "nmr-2d", "ir", "uvvis", "fluor", "cd", "epr", "ms", "hrms", "ea", "xray", "other"];
export const STYLE_PRESETS: { id: string; label: string; style: LineStyle }[] = [
    { id: "intl", label: "International (ACS, Wiley, RSC)",
      style: { decimal: ".", nmrHyphen: false, deltaEq: false, colon: false, assignments: true, sep: "; ", order: DEFAULT_ORDER } },
    { id: "de", label: "German thesis",
      style: { decimal: ",", nmrHyphen: true, deltaEq: true, colon: true, assignments: true, sep: "<br>",
               order: ["nmr-1h", "nmr-13c", "nmr-x", "nmr-2d", "ir", "uvvis", "fluor", "cd", "epr", "ms", "hrms", "ea", "mp", "rf", "rotation", "xray", "other"] } },
];
let style: LineStyle = { ...STYLE_PRESETS[0].style };
export const lineStyle = () => style;
export function setLineStyle(s: Partial<LineStyle> | undefined) { style = { ...STYLE_PRESETS[0].style, ...(s ?? {}) }; }

// Einträge in der Reihenfolge des Stils (gleiche Methode: wie eingegeben)
export function sortEntries<T extends { method: string }>(entries: T[]): T[] {
    const rank = (id: string) => { const i = style.order.indexOf(id); return i < 0 ? 1000 : i; };
    return entries.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e.method) - rank(b.e.method) || a.i - b.i).map(x => x.e);
}

// Stil auf eine fertige Zeile anwenden (nur Text außerhalb der Tags wird verändert)
function applyStyle(html: string): string {
    let out = html;
    if (style.nmrHyphen) out = out.replace(/(<sup>\d+<\/sup>[A-Z][a-z]?(?:\{[^}]*\})?|\b(?:2D|COSY|HSQC|HMBC|NOESY|ROESY|TOCSY)) NMR\b/g, "$1-NMR");
    if (style.colon) out = out.replace(/^((?:(?!<br>).)*?\b(?:NMR|IR|HRMS|MS|UV\/Vis|CD|EPR|Fluorescence|COSY|HSQC|HMBC|NOESY|ROESY|TOCSY|DOSY)\b[^()]*\([^)]*\))\s+(?=\S)(?!:)/, "$1: ");
    if (style.deltaEq) out = out.replace(/<i>δ<\/i>\s+(?!=)/g, "<i>δ</i> = ");
    if (style.decimal === ",") {
        out = out.split(/(<[^>]+>)/).map(part => part.startsWith("<") ? part : part.replace(/(\d)\.(\d)/g, "$1,$2")).join("");
    }
    return out;
}

// Werte mit berechneten Feldern ergänzt (leere auto-Felder)
export function resolvedValues(m: MethodDef, e: DataEntry, ctx: LineContext): Record<string, string | string[][]> {
    const v: Record<string, string | string[][]> = { ...e.values };
    const s = (k: string) => typeof v[k] === "string" ? (v[k] as string).trim() : "";
    // Standardwerte (Drehwert bei 20 °C und der D-Linie), sobald sonst etwas eingetragen ist
    const own = m.fields.some(f => !f.default && (typeof v[f.key] === "string" ? !!s(f.key) : Array.isArray(v[f.key]) && (v[f.key] as string[][]).some(r => r.some(c => c?.trim()))));
    if (own) for (const f of m.fields) if (f.default && !s(f.key)) v[f.key] = f.default;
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
            if (ionField && !s(ionField.key)) v[ionField.key] = (style.ionFormula === "adduct" && adductFormula(ctx.formula, s("ion"))) || r.formula;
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
            const hzInRow = /\{J\}\s*Hz/.test(f.row ?? "");
            const cols = f.columns ?? [];
            const ix = (k: string) => cols.findIndex(c => c.key === k);
            const [iM, iJ, iN, iA] = [ix("mult"), ix("J"), ix(cols.some(c => c.key === "nH") ? "nH" : "n"), ix("assign")];
            return rows.map(r0 => {
              let r = r0;
              if (iM >= 0 && iJ >= 0 && iA >= 0) {
                  const t = tidyNmrCells({ mult: r[iM] ?? "", J: r[iJ] ?? "", n: iN >= 0 ? r[iN] ?? "" : "", assign: r[iA] ?? "" });
                  r = [...r]; r[iM] = t.mult; r[iJ] = t.J; r[iA] = t.assign; if (iN >= 0) r[iN] = t.n;
              }
              return evalNodes(tpl, ck => {
                const ci = cols.findIndex(c => c.key === ck);
                if (ci >= 0) {
                    if (!style.assignments && /^(assign|note)$/.test(ck)) return null;
                    let c = (r[ci] ?? "").trim();
                    // Dezimalkomma: Zahlenlisten in einer Zelle (J = 8.0, 2.0) mit ";" trennen
                    if (style.decimal === ",") c = c.replace(/(\d)\s*,\s+(?=[−-]?\d)/g, "$1; ");
                    if (!c) return null;
                    const out = fmtValue(c, undefined, ck);
                    // Kopplungen stehen manchmal mit in der Zuordnung ("3J2,3 = 4.3 Hz, H-2")
                    return ck === "assign" ? fmtCoupling(fmtAssign(out, m.id)) : ck === "J" ? (hzInRow ? hzEach(fmtCoupling(out), !!style.hzEach) : fmtCoupling(out)) : out;
                }
                return scalar(ck);
            }).html.replace(/<i>J<\/i> = (?=<sup>\d<\/sup><i>J<\/i>)/g, ""); }).join(style.decimal === "," && (f.join ?? ", ") === ", " ? "; " : f.join ?? ", ");
        }
        if (f?.type === "image") return null;
        return scalar(key);
    };
    const r = evalNodes(parse(m.line), get);
    if (!r.filled) return "";          // nichts eingetragen (nur "gemessen" markiert)
    const html = r.html.replace(/\(\s*,\s*/g, "(").replace(/\s+([,.;)])/g, "$1").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
    return html ? protectLine(applyStyle(html)) : "";
}

// Alle Zeilen einer Verbindung als ein Absatz (Stil: Reihenfolge, Trenner, Schlusspunkt)
export function dataParagraph(entries: DataEntry[], ctx: LineContext, sep = style.sep): string {
    const lines = sortEntries(entries.filter(e => !e.hidden)).map(e => { const m = methodById(e.method); return m ? lineHtml(m, e, ctx) : ""; }).filter(Boolean);
    if (!lines.length) return "";
    return sep === "<br>" ? lines.map(l => l + ".").join("<br>") : lines.join(sep) + ".";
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
