// src/analytics/parse-text.ts
// SI-Text in Einträge zerlegen: die Zeilen, die man aus MestReNova (Multiplet Report), TopSpin oder einem
// fertigen SI kopiert. Erkennt NMR (alle Kerne, 2D), IR, HRMS, MS, UV/Vis, mp, Rf, [α], Elementaranalyse.
export interface ParsedEntry { method: string; values: Record<string, string | string[][]> }

const SUPN: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };
const norm = (s: string) => s.replace(/[⁰¹²³⁴-⁹]/g, c => SUPN[c]).replace(/[₀-₉]/g, c => String(c.charCodeAt(0) - 0x2080))
    .replace(/[−–—\u2010\u2011]/g, "-").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();

// An Kommas außerhalb von Klammern trennen
function splitTop(s: string, sep = /[,;]/): string[] {
    const out: string[] = [];
    let depth = 0, cur = "";
    for (const ch of s) {
        if (ch === "(" || ch === "[") depth++;
        if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
        if (depth === 0 && sep.test(ch)) { if (cur.trim()) out.push(cur.trim()); cur = ""; }
        else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

// "(400 MHz, CDCl3, 298 K)" → Frequenz, Lösungsmittel, Temperatur
function header(h: string) {
    const parts = splitTop(h, /,/);
    const v: Record<string, string> = {};
    for (const p of parts) {
        const f = /^([\d.]+)\s*MHz$/i.exec(p); if (f) { v.freq = f[1]; continue; }
        const t = /^([\d.]+)\s*K$/i.exec(p); if (t) { v.temp = t[1]; continue; }
        if (!v.solvent) v.solvent = p;
    }
    return v;
}

const START = /(?:(?<=^|[\s.;:])(?:\d{1,3}[A-Z][a-z]?(?:\s*\{\s*1H\s*\})?\s*NMR|(?:1H,?\s*1H-)?(?:COSY|HSQC|HMBC|NOESY|ROESY|TOCSY)\b|IR\b|FT-?IR\b|HRMS\b|(?:LR|GC-|LC-)?MS\b|UV\s*\/?\s*Vis\b|UV\b|mp\b|m\.p\.|Rf\b|R\s*f\b|\[\s*α\s*\]|\[\s*a\s*\]|Anal\.|Elemental analysis))/gi;

export function parseSiText(raw: string): ParsedEntry[] {
    const text = norm(raw);
    // Abschnitte: jeweils vom Beginn einer Angabe bis zum nächsten
    const starts = [...text.matchAll(START)].map(m => m.index!);
    const out: ParsedEntry[] = [];
    starts.forEach((s, i) => {
        const chunk = text.slice(s, starts[i + 1] ?? text.length).replace(/[\s.;,]+$/, "");
        const e = parseChunk(chunk);
        if (e) out.push(e);
    });
    return out;
}

function parseChunk(c: string): ParsedEntry | null {
    let m: RegExpExecArray | null;
    // --- 1D-NMR ---
    if ((m = /^(\d{1,3})([A-Z][a-z]?)(\s*\{\s*1H\s*\})?\s*NMR\s*\(([^)]*)\)\s*[:,]?\s*(?:δ|d|delta)?\s*(?:\/?\s*ppm|\(ppm\))?\s*[=:]?\s*(.*)$/i.exec(c))) {
        const [, mass, el, dec, head, body] = m;
        const nucleus = mass + el, v: Record<string, string | string[][]> = header(head);
        const sigs = splitTop(body, /,|;/).map(s => parseSignal(s)).filter((x): x is Signal => !!x);
        if (nucleus === "1H") {
            v.peaks = sigs.map(s => [s.shift, s.mult, s.J, s.n, s.assign]);
            return { method: "nmr-1h", values: v };
        }
        if (nucleus === "13C") {
            v.peaks = sigs.map(s => [s.shift, s.mult, s.J, s.n, s.assign]);
            return { method: "nmr-13c", values: v };
        }
        v.nucleus = nucleus; v.decoupled = dec ? "{1H}" : "";
        v.peaks = sigs.map(s => [s.shift, s.mult, s.J, s.n, s.assign]);
        return { method: "nmr-x", values: v };
    }
    // --- 2D-NMR ---
    if ((m = /^((?:1H,?\s*1H-)?(?:COSY|HSQC|HMBC|NOESY|ROESY|TOCSY))\s*(?:\(([^)]*)\))?\s*[:]?\s*(.*)$/i.exec(c))) {
        const v: Record<string, string | string[][]> = { experiment: m[1].toUpperCase().replace(/^1H,?\s*1H-/, ""), ...(m[2] ? header(m[2]) : {}) };
        v.corr = splitTop(m[3], /;/).map(p => { const q = /^([\d.]+)\s*\/\s*([\d.,\s]+?)\s*(?:\((.*)\))?$/.exec(p); return q ? [q[1], q[2].trim(), q[3] ?? ""] : null; })
            .filter((x): x is string[] => !!x);
        return { method: "nmr-2d", values: v };
    }
    // --- IR ---
    if ((m = /^(?:FT-?)?IR\s*(?:\(([^)]*)\))?\s*[:,]?\s*(?:ν̃|ν|v|nu|~v)?\s*(?:max)?\s*(?:\/\s*cm-1|\(cm-1\))?\s*[=:]?\s*(.*?)\s*(?:cm-1|cm\^-1|cm⁻¹)?$/i.exec(c))) {
        const bands = splitTop(m[2], /,|;/).map(b => { const q = /^([\d.]+)\s*(?:\(?\s*(vs|s|m|w|br|vw|sh|br\s*s|br\s*m|br\s*w)\s*\)?)?/i.exec(b); return q ? [q[1], q[2] ?? "", ""] : null; })
            .filter((x): x is string[] => !!x);
        if (!bands.length) return null;
        return { method: "ir", values: { technique: m[1] ?? "", bands } };
    }
    // --- HRMS ---
    if ((m = /^HRMS\s*(?:\(([^)]*)\))?\s*[:,]?\s*(?:m\/z)?\s*[:]?\s*(?:\[?(M[^\]]*)\]?\s*([+-]?)\s*)?.*?(?:calcd|calc\.|calculated)\s*(?:for)?\s*([A-Za-z0-9()]+)?\s*(\[[^\]]+\]\s*\d*[+-]•?)?\s*[:,]?\s*([\d.]+)\s*[,;]?\s*found\s*[:,]?\s*([\d.]+)/i.exec(c))) {
        const head = splitTop(m[1] ?? "", /,/);
        const ion = m[5]?.replace(/\s+/g, "").replace(/-$/, "−").replace(/^\[M-/, "[M−") ?? (m[2] ? `[${m[2]}]${m[3] || "+"}` : "");
        return { method: "hrms", values: { ionization: head[0] ?? "", analyzer: head[1] ?? "", ion, ionformula: m[4] ?? "", calcd: m[6], found: m[7] } };
    }
    // --- MS mit Peakliste ---
    if ((m = /^(?:LR|GC-|LC-)?MS\s*(?:\(([^)]*)\))?\s*[:,]?\s*(?:m\/z)?\s*(?:\(%\))?\s*[=:]?\s*(.*)$/i.exec(c))) {
        const peaks = splitTop(m[2], /,|;/).map(p => { const q = /^([\d.]+)\s*(?:\(([\d.]+)\))?\s*(.*)$/.exec(p); return q ? [q[1], q[2] ?? "", q[3].trim()] : null; })
            .filter((x): x is string[] => !!x);
        if (!peaks.length) return null;
        return { method: "ms", values: { ionization: m[1] ?? "", peaks } };
    }
    // --- UV/Vis ---
    if ((m = /^UV\s*\/?\s*(?:Vis)?\s*(?:\(([^)]*)\))?\s*[:,]?\s*(?:λ|l)?\s*(?:max)?\s*(?:\((?:log\s*)?ε\))?\s*[=:]?\s*(.*?)\s*(?:nm)?$/i.exec(c))) {
        const bands = splitTop(m[2], /,|;/).map(b => { const q = /^([\d.]+)\s*(?:nm)?\s*(?:\(([^)]*)\))?/.exec(b); return q ? [q[1], q[2] ?? ""] : null; })
            .filter((x): x is string[] => !!x);
        return bands.length ? { method: "uvvis", values: { solvent: m[1] ?? "", bands } } : null;
    }
    // --- Schmelzpunkt ---
    if ((m = /^(?:mp|m\.p\.)\s*[:=]?\s*([\d.]+\s*(?:-\s*[\d.]+)?)\s*°?\s*C?\s*(?:\((.*)\))?/i.exec(c)))
        return { method: "mp", values: { value: m[1].replace(/\s*-\s*/, "–"), solvent: m[2] && !/dec/i.test(m[2]) ? m[2] : "", note: m[2] && /dec/i.test(m[2]) ? "decomp." : "" } };
    // --- Rf ---
    if ((m = /^R\s*f\s*[:=]?\s*([\d.]+)\s*(?:\(([^)]*)\))?\s*,?\s*(.*)$/i.exec(c)))
        return { method: "rf", values: { value: m[1], eluent: m[2] ?? "", stain: m[3] ?? "" } };
    // --- Drehwert ---
    if ((m = /^\[\s*[αa]\s*\]\s*([A-Z]|\d{3})?\s*(\d+)?\s*[:=]?\s*([+-]?[\d.]+)\s*°?\s*\(\s*c\s*=?\s*([\d.]+)\s*,\s*([^)]*)\)/i.exec(c)))
        return { method: "rotation", values: { lambda: m[1] ?? "D", temp: m[2] ?? "", value: m[3].replace(/^-/, "−"), conc: m[4], solvent: m[5].trim() } };
    // --- Elementaranalyse ---
    if ((m = /^(?:Anal\.|Elemental analysis)\s*(?:calcd|calc\.)?\s*(?:for)?\s*([A-Za-z0-9()·]+)?\s*[:,]?\s*(.*?)\s*\.?\s*Found\s*[:,]?\s*(.*)$/i.exec(c)))
        return { method: "ea", values: { formula: m[1] ?? "", calcd: m[2].replace(/\.$/, ""), found: m[3].replace(/\.$/, "") } };
    return null;
}

interface Signal { shift: string; mult: string; J: string; n: string; assign: string }

// Tabellenzeile, in der Multiplizität, Kopplungen oder nH in der Zuordnung stehen ("ddddd, 2J4,4' = 13.9 Hz, H-4"):
// in die richtigen Spalten verteilen (leere Spalten werden gefüllt, sonst bleibt alles, wie es ist)
export function tidyNmrCells(c: { mult: string; J: string; n: string; assign: string }): { mult: string; J: string; n: string; assign: string } {
    if (!c.assign || !/^(br\.?\s*)?[sdtqpm]{1,6}\s*(,|$)|\d\s*J|\bJ\s*=|\b\d+\s*H\b/.test(c.assign)) return c;
    const s = parseSignal(`0 (${c.assign})`, true);
    if (!s || (s.mult && c.mult) || (s.J && c.J) || (s.n && c.n)) return c;
    return { mult: c.mult || s.mult, J: c.J || s.J, n: c.n || s.n, assign: s.assign };
}
// "7.26 (d, J = 8.0 Hz, 2H, H-3)", "7.30-7.25 (m, 2H)", "128.5 (2C)", "161.2 (d, J = 245.1 Hz)", "170.1"
function parseSignal(s: string, strict = false): Signal | null {
    const m = /^(-?[\d.]+(?:\s*-\s*-?[\d.]+)?)\s*(?:\((.*)\))?\s*(.*)$/.exec(s.trim());
    if (!m) return null;
    const sig: Signal = { shift: m[1].replace(/\s*-\s*(?=\d)/, "–"), mult: "", J: "", n: "", assign: m[3] ?? "" };
    // Kopplung mit Kernen ("3J5,6E = 17.2 Hz", "3 J1', 2 = 9.0"): das Komma zwischen den Kernen trennt keine Teile
    const NUC = "[A-Za-z]{0,2}\\d+[A-Za-z]?['′’]*";
    const inner = (m[2] ?? "").replace(new RegExp(`(\\d\\s*J\\s*\\(?\\s*${NUC})\\s*,\\s*(?=${NUC}\\s*\\)?\\s*=)`, "g"), "$1\u0001");
    const parts = inner ? splitTop(inner, /,/) : [];
    let jParts: string[] = [];
    for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        let q: RegExpExecArray | null;
        if ((q = new RegExp(`^(\\d)\\s*J\\s*\\(?\\s*(${NUC})\\s*[\u0001,–-]\\s*(${NUC})\\s*\\)?\\s*=\\s*([\\d.]+)(?:\\s*Hz)?$`).exec(p))) {
            jParts.push(`${q[1]}J${q[2]},${q[3]} = ${q[4]}`);
        } else if ((q = /^(?:J|3J|2J|1J|nJ|JH-?H|JC-?F|JH-?F|JP-?H)?\s*(?:\([^)]*\))?\s*=\s*([\d.]+)(?:\s*Hz)?$/i.exec(p))) {
            jParts.push(q[1]);
            // weitere Kopplungen "J = 7.1, 2.0 Hz" stehen als eigene Teile
            while (i + 1 < parts.length && /^[\d.]+(\s*Hz)?$/.test(parts[i + 1])) jParts.push(parts[++i].replace(/\s*Hz/, ""));
        } else if ((q = /^([\d.]+)\s*([HCFNP])$/i.exec(p))) sig.n = q[1];
        // beliebige Kombinationen bis sechsfach (ddddd, dddt, dtdd …)
        else if (/^(br\.?\s*)?([sdtqpm]{1,6}|quint|sext|sept|hept|br|app\.?\s*\w+|AB|ABq|AA'BB'|virt\.?\s*\w+)$/i.test(p)) sig.mult = p;
        else if (!strict && !sig.mult && !jParts.length && /^[a-z]{1,4}$/i.test(p)) sig.mult = p;
        else { const a = p.replace(/\u0001/g, ","); sig.assign = sig.assign ? sig.assign + ", " + a : a; }
    }
    sig.J = jParts.join(", ");
    return sig;
}
