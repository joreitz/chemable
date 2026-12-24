// src/analytics/spectra.ts
// Rohdaten lesen und als Spektrum zeichnen: JCAMP-DX (IR, NMR, MS, UV …), Bruker TopSpin (1D und 2D,
// verarbeitete Daten pdata/1), Bruker EPR (BES3T .DSC/.DTA) und Zweispalten-Text (CSV/TXT).
import * as fs from "fs";
import * as path from "path";

export interface Spectrum1D {
    kind: "1d";
    x: number[]; y: number[];
    xLabel: string; yLabel?: string;
    reverseX?: boolean;          // NMR, IR: x fällt nach rechts
    sticks?: boolean;            // MS: Striche statt Linie
    invertPeaks?: boolean;       // IR in Transmission: Banden zeigen nach unten
    params: Record<string, string>;
    peaks?: number[];            // gefundene oder mitgelieferte Peaks (x)
}
export interface Spectrum2D {
    kind: "2d";
    data: Float64Array; n1: number; n2: number;      // Zeilen (F1) × Spalten (F2)
    f1: [number, number]; f2: [number, number];        // ppm-Bereich (links, rechts)
    xLabel: string; yLabel: string;
    params: Record<string, string>;
}
export type Spectrum = Spectrum1D | Spectrum2D;

// --- JCAMP-Parameter (auch Bruker acqus/procs) ---
export function jcampParams(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /^##\$?([^=]+)=\s*(.*)$/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
        let v = m[2].trim();
        // Bruker-Arrays "(0..63)" stehen in der nächsten Zeile
        if (/^\(\d+\.\.\d+\)/.test(v)) { const next = text.slice(re.lastIndex + 1).split(/\r?\n/)[0]; v = next.trim(); }
        out[m[1].trim().toUpperCase().replace(/[\s_-]/g, "")] = v.replace(/^<(.*)>$/, "$1");
    }
    return out;
}

// --- JCAMP-DX: XYDATA (AFFN und ASDF: SQZ, DIF, DUP), XYPOINTS, PEAK TABLE, NTUPLES (erste Seite) ---
const SQZ: Record<string, number> = { "@": 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, I: 9, a: -1, b: -2, c: -3, d: -4, e: -5, f: -6, g: -7, h: -8, i: -9 };
const DIF: Record<string, number> = { "%": 0, J: 1, K: 2, L: 3, M: 4, N: 5, O: 6, P: 7, Q: 8, R: 9, j: -1, k: -2, l: -3, m: -4, n: -5, o: -6, p: -7, q: -8, r: -9 };
const DUP: Record<string, number> = { S: 1, T: 2, U: 3, V: 4, W: 5, X: 6, Y: 7, Z: 8, s: 9 };

function decodeLine(line: string): number[] {
    // Tokens: Zahl, SQZ-, DIF-, DUP-Zeichen mit folgenden Ziffern
    const toks = line.match(/[+-]?\d*\.?\d+(?:[eE][+-]?\d+)?|[@A-Ia-i][\d.]*|[%J-Rj-r][\d.]*|[S-Zs][\d]*/g) ?? [];
    const out: number[] = [];
    let last = 0, lastWasDif = false, prevDelta = 0;
    for (const t of toks) {
        const c = t[0];
        if (c in SQZ) { last = parseFloat(String(SQZ[c]).replace(/^(-?)(\d)/, `$1$2${t.slice(1)}`)); out.push(last); lastWasDif = false; }
        else if (c in DIF) { prevDelta = parseFloat(String(DIF[c]).replace(/^(-?)(\d)/, `$1$2${t.slice(1)}`)); last += prevDelta; out.push(last); lastWasDif = true; }
        else if (c in DUP) {
            const n = parseInt(String(DUP[c]) + t.slice(1), 10) - 1;
            for (let k = 0; k < n; k++) { if (lastWasDif) last += prevDelta; out.push(last); }
        } else { last = parseFloat(t); out.push(last); lastWasDif = false; }
    }
    return out;
}

export function parseJcamp(text: string): Spectrum1D | null {
    const p = jcampParams(text);
    const lines = text.split(/\r?\n/);
    const xFactor = parseFloat(p.XFACTOR ?? "1") || 1, yFactor = parseFloat(p.YFACTOR ?? "1") || 1;
    let x: number[] = [], y: number[] = [];
    const start = lines.findIndex(l => /^##(XYDATA|DATA\s*TABLE)=\s*\(X\+\+\((Y\.\.Y|R\.\.R)\)\)/i.test(l));
    const pts = lines.findIndex(l => /^##(XYPOINTS|PEAKTABLE|PEAK TABLE)=\s*\(XY\.\.XY\)/i.test(l));
    if (start >= 0) {
        const first = parseFloat(p.FIRSTX ?? "0"), lastX = parseFloat(p.LASTX ?? "0"), n = parseInt(p.NPOINTS ?? "0", 10);
        let prevLastY: number | null = null;
        for (let i = start + 1; i < lines.length && !lines[i].startsWith("##"); i++) {
            const vals = decodeLine(lines[i].replace(/\$\$.*$/, ""));
            if (vals.length < 2) continue;
            let ys = vals.slice(1);
            // DIF-Prüfwert: erste Y-Zahl wiederholt die letzte der vorigen Zeile
            if (prevLastY !== null && Math.abs(ys[0] - prevLastY) < 1e-9 && /[%J-Rj-r]/.test(lines[i - 1])) ys = ys.slice(1);
            prevLastY = vals[vals.length - 1];
            for (const v of ys) y.push(v * yFactor);
        }
        const count = n || y.length;
        y = y.slice(0, count);
        const step = count > 1 ? (lastX - first) / (count - 1) : 0;
        x = y.map((_v, i) => first + i * step);
    } else if (pts >= 0) {
        for (let i = pts + 1; i < lines.length && !lines[i].startsWith("##"); i++) {
            const nums = lines[i].split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite);
            for (let k = 0; k + 1 < nums.length; k += 2) { x.push(nums[k] * xFactor); y.push(nums[k + 1] * yFactor); }
        }
    } else return null;
    if (!x.length) return null;
    const type = (p.DATATYPE ?? "").toUpperCase(), xu = (p.XUNITS ?? "").toUpperCase(), yu = (p.YUNITS ?? "").toUpperCase();
    const isNmr = /NMR/.test(type), isIr = /INFRARED|IR/.test(type) || /1\/CM/.test(xu), isMs = /MASS/.test(type);
    // NMR in Hz → ppm
    if (isNmr && /HZ/.test(xu)) { const sf = parseFloat(p[".OBSERVEFREQUENCY"] ?? p.OBSERVEFREQUENCY ?? "0"); if (sf) x = x.map(v => v / sf); }
    const s: Spectrum1D = {
        kind: "1d", x, y,
        xLabel: isNmr ? "δ (ppm)" : isIr ? "ν̃ (cm⁻¹)" : isMs ? "m/z" : (p.XUNITS ?? "x"),
        yLabel: p.YUNITS, reverseX: isNmr || isIr, sticks: isMs && pts >= 0, invertPeaks: isIr && /TRANSMITTANCE/.test(yu),
        params: p,
    };
    if (isIr) s.peaks = pickPeaks(s, 0.04, 14);
    return s;
}

// Einfache Peaksuche: lokale Extrema über einem Anteil des Bereichs, höchstens max Stück
export function pickPeaks(s: Spectrum1D, frac = 0.05, max = 30): number[] {
    const { x, y } = s;
    if (y.length < 5) return [];
    const v = s.invertPeaks ? y.map(q => -q) : y;
    let lo = Infinity, hi = -Infinity;
    for (const q of v) { if (q < lo) lo = q; if (q > hi) hi = q; }
    const base = s.invertPeaks ? lo : median(v);
    const thr = base + (hi - base) * frac;
    const w = Math.max(2, Math.round(v.length / 400));
    const found: { x: number; h: number }[] = [];
    for (let i = w; i < v.length - w; i++) {
        if (v[i] < thr) continue;
        let isMax = true;
        for (let k = 1; k <= w && isMax; k++) if (v[i - k] > v[i] || v[i + k] > v[i]) isMax = false;
        if (isMax && !(found.length && Math.abs(found[found.length - 1].x - x[i]) < Math.abs(x[1] - x[0]) * w)) found.push({ x: x[i], h: v[i] });
    }
    return found.sort((a, b) => b.h - a.h).slice(0, max).map(f => f.x).sort((a, b) => b - a);
}
function median(a: number[]) { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] ?? 0; }

// --- Bruker TopSpin: Ordner einer Messung (…/10) oder pdata/1 ---
export function isBrukerDir(p: string): boolean {
    try { return fs.statSync(p).isDirectory() && (fs.existsSync(path.join(p, "acqus")) || fs.existsSync(path.join(p, "procs"))); } catch { return false; }
}
export function readBruker(dir: string): Spectrum | null {
    let exp = dir, pdata = dir;
    if (fs.existsSync(path.join(dir, "procs"))) { pdata = dir; exp = path.resolve(dir, "..", ".."); }
    else {
        const pd = path.join(dir, "pdata");
        const sub = fs.existsSync(pd) ? fs.readdirSync(pd).filter(n => fs.existsSync(path.join(pd, n, "procs"))).sort((a, b) => +a - +b)[0] : undefined;
        if (!sub) return null;
        pdata = path.join(pd, sub);
    }
    const read = (f: string) => { try { return jcampParams(fs.readFileSync(f, "latin1")); } catch { return {} as Record<string, string>; } };
    const acqus = read(path.join(exp, "acqus")), procs = read(path.join(pdata, "procs"));
    const nuc = (acqus.NUC1 ?? "").replace(/^<|>$/g, "");
    const params: Record<string, string> = {
        nucleus: nuc, freq: acqus.SFO1 ? String(Math.round(parseFloat(acqus.SFO1))) : "",
        solvent: acqus.SOLVENT ?? "", temp: acqus.TE ? String(Math.round(parseFloat(acqus.TE))) : "", pulprog: acqus.PULPROG ?? "",
    };
    const dtyp = procs.DTYPP ?? "0", big = (procs.BYTORDP ?? "0") === "1", nc = parseInt(procs.NCPROC ?? "0", 10);
    const readData = (f: string): Float64Array | null => {
        let buf: Buffer;
        try { buf = fs.readFileSync(f); } catch { return null; }
        const n = dtyp === "2" ? buf.length / 8 : buf.length / 4;
        const out = new Float64Array(n), k = Math.pow(2, nc);
        for (let i = 0; i < n; i++) out[i] = (dtyp === "2" ? (big ? buf.readDoubleBE(i * 8) : buf.readDoubleLE(i * 8)) : (big ? buf.readInt32BE(i * 4) : buf.readInt32LE(i * 4))) * k;
        return out;
    };
    const axis = (pr: Record<string, string>, n: number): [number, number] => {
        const off = parseFloat(pr.OFFSET ?? "0"), sw = parseFloat(pr.SWP ?? "0") / (parseFloat(pr.SF ?? "1") || 1);
        return [off, off - sw * (n - 1) / n];
    };
    // 2D?
    if (fs.existsSync(path.join(pdata, "2rr"))) {
        const proc2 = read(path.join(pdata, "proc2s"));
        const n2 = parseInt(procs.SI ?? "0", 10), n1 = parseInt(proc2.SI ?? "0", 10);
        const x2 = parseInt(procs.XDIM ?? String(n2), 10) || n2, x1 = parseInt(proc2.XDIM ?? String(n1), 10) || n1;
        const raw = readData(path.join(pdata, "2rr"));
        if (!raw || !n1 || !n2 || raw.length < n1 * n2) return null;
        // Untermatrizen (XDIM) in Zeilenform bringen
        const data = new Float64Array(n1 * n2);
        const nb2 = n2 / x2;
        let idx = 0;
        for (let b1 = 0; b1 < n1 / x1; b1++) for (let b2 = 0; b2 < nb2; b2++)
            for (let r = 0; r < x1; r++) for (let c = 0; c < x2; c++) data[(b1 * x1 + r) * n2 + b2 * x2 + c] = raw[idx++];
        const acqu2 = read(path.join(exp, "acqu2s"));
        const nuc2 = (acqus.NUC2 && acqus.NUC2 !== "off" ? acqus.NUC2 : acqu2.NUC1 ?? nuc).replace(/^<|>$/g, "");
        params.experiment = experimentOf(params.pulprog);
        params.nucleus2 = nuc2;
        return { kind: "2d", data, n1, n2, f2: axis(procs, n2), f1: axis(proc2, n1),
                 xLabel: `δ(${pretty(nuc)}) (ppm)`, yLabel: `δ(${pretty(params.experiment === "COSY" || params.experiment === "NOESY" || params.experiment === "ROESY" || params.experiment === "TOCSY" ? nuc : nuc2)}) (ppm)`, params };
    }
    const y = readData(path.join(pdata, "1r"));
    if (!y) return null;
    const [a, b] = axis(procs, y.length);
    const x = Array.from(y, (_v, i) => a + (b - a) * i / Math.max(1, y.length - 1));
    const s: Spectrum1D = { kind: "1d", x, y: Array.from(y), xLabel: "δ (ppm)", reverseX: true, params };
    // Peakliste aus TopSpin (peaklist.xml), falls vorhanden
    try {
        const xml = fs.readFileSync(path.join(pdata, "peaklist.xml"), "utf8");
        s.peaks = [...xml.matchAll(/<Peak1D[^>]*\bF1="([-\d.]+)"/g)].map(m => parseFloat(m[1]));
    } catch { /* keine Peakliste */ }
    return s;
}
const pretty = (nuc: string) => nuc.replace(/^(\d+)([A-Za-z]+)$/, (_w, m: string, e: string) => m.split("").map(d => "⁰¹²³⁴⁵⁶⁷⁸⁹"[+d]).join("") + e);
function experimentOf(pp: string): string {
    const p = pp.toLowerCase();
    return /hsqc.*tocsy/.test(p) ? "HSQC-TOCSY" : /hsqc|hmqc/.test(p) ? "HSQC" : /hmbc/.test(p) ? "HMBC" : /noesy/.test(p) ? "NOESY"
        : /roesy/.test(p) ? "ROESY" : /tocsy|mlev|dipsi/.test(p) ? "TOCSY" : /cosy/.test(p) ? "COSY" : /h2bc/.test(p) ? "H2BC" : /hoesy/.test(p) ? "HOESY" : "2D";
}

// --- Bruker EPR (Xepr): .DSC (Parameter) + .DTA (Daten) ---
export function readEpr(file: string): Spectrum1D | null {
    const base = file.replace(/\.(DSC|DTA|dsc|dta)$/, "");
    const dscFile = [base + ".DSC", base + ".dsc"].find(f => fs.existsSync(f)), dtaFile = [base + ".DTA", base + ".dta"].find(f => fs.existsSync(f));
    if (!dscFile || !dtaFile) return null;
    const dsc = fs.readFileSync(dscFile, "latin1");
    const val = (k: string) => new RegExp(`^${k}\\s+(.+)$`, "m").exec(dsc)?.[1].trim().replace(/^'|'$/g, "") ?? "";
    const n = parseInt(val("XPTS"), 10), xmin = parseFloat(val("XMIN")), xwid = parseFloat(val("XWID"));
    const big = val("BSEQ") !== "LIT", fmt = val("IRFMT") || "D", cplx = val("IKKF") === "CPLX";
    const buf = fs.readFileSync(dtaFile);
    const size = fmt === "D" ? 8 : 4, stride = cplx ? 2 : 1;
    const y: number[] = [];
    for (let i = 0; i < n && (i * stride + 1) * size <= buf.length; i++) {
        const o = i * stride * size;
        y.push(fmt === "D" ? (big ? buf.readDoubleBE(o) : buf.readDoubleLE(o)) : fmt === "F" ? (big ? buf.readFloatBE(o) : buf.readFloatLE(o)) : (big ? buf.readInt32BE(o) : buf.readInt32LE(o)));
    }
    const x = y.map((_v, i) => xmin + xwid * i / Math.max(1, n - 1));
    const mwfq = parseFloat(val("MWFQ"));
    const unit = val("XUNI") || "G";
    const params: Record<string, string> = { freq: mwfq ? (mwfq / 1e9).toFixed(4) : "", temp: val("STMP") || "" };
    // g am Nulldurchgang zwischen Maximum und Minimum (Ableitungsspektrum)
    if (mwfq && y.length) {
        let iMax = 0, iMin = 0;
        y.forEach((v, i) => { if (v > y[iMax]) iMax = i; if (v < y[iMin]) iMin = i; });
        const [a, b] = iMax < iMin ? [iMax, iMin] : [iMin, iMax];
        for (let i = a; i < b; i++) if ((y[i] >= 0) !== (y[i + 1] >= 0)) {
            const xc = x[i] + (x[i + 1] - x[i]) * y[i] / (y[i] - y[i + 1]);
            const tesla = unit === "mT" ? xc / 1000 : xc / 10000;
            params.g = (6.62607015e-34 * mwfq / (9.2740100783e-24 * tesla)).toFixed(4);
            break;
        }
    }
    return { kind: "1d", x, y, xLabel: `B (${unit})`, params };
}

// --- Zwei Spalten Text (CSV, TXT, ASC): x, y ---
export function readXY(text: string, xLabel = "x"): Spectrum1D | null {
    const x: number[] = [], y: number[] = [];
    for (const line of text.split(/\r?\n/)) {
        const nums = line.trim().split(/[\s,;\t]+/).map(v => parseFloat(v.replace(/,(?=\d+$)/, ".")));
        if (nums.length >= 2 && nums.slice(0, 2).every(Number.isFinite)) { x.push(nums[0]); y.push(nums[1]); }
    }
    return x.length > 3 ? { kind: "1d", x, y, xLabel, params: {} } : null;
}

// --- Zeichnen als SVG ---
const fmtTick = (v: number, step: number) => { const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)); return v.toFixed(d); };
function ticks(a: number, b: number, n = 8): { v: number; step: number }[] {
    const lo = Math.min(a, b), hi = Math.max(a, b), raw = (hi - lo) / n;
    const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const step = [1, 2, 5, 10].map(k => k * mag).find(s => s >= raw) ?? raw;
    const out: { v: number; step: number }[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push({ v, step });
    return out;
}
const X = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function spectrumSvg(s: Spectrum, opts: { width?: number; height?: number; title?: string; labelPeaks?: boolean } = {}): string {
    const W = opts.width ?? 760, H = opts.height ?? 300, ml = 20, mr = 20, mt = opts.title ? 26 : 12, mb = 40;
    const pw = W - ml - mr, ph = H - mt - mb;
    let body = "";
    let xa: number, xb: number;
    if (s.kind === "1d") {
        xa = Math.min(...s.x); xb = Math.max(...s.x);
        if (s.reverseX) [xa, xb] = [xb, xa];
        let lo = Infinity, hi = -Infinity;
        for (const v of s.y) { if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi === lo) hi = lo + 1;
        const px = (x: number) => ml + (x - xa) / (xb - xa) * pw;
        const py = (y: number) => mt + ph - (y - lo) / (hi - lo) * ph * 0.92;
        // auf ~2000 Punkte ausdünnen (Min/Max je Pixelspalte)
        const cols = new Map<number, { min: number; max: number; first: number; last: number }>();
        s.x.forEach((x, i) => {
            const c = Math.round(px(x) * 2), y = s.y[i], e = cols.get(c);
            if (!e) cols.set(c, { min: y, max: y, first: y, last: y }); else { e.min = Math.min(e.min, y); e.max = Math.max(e.max, y); e.last = y; }
        });
        const keys = [...cols.keys()].sort((a, b) => a - b);
        if (s.sticks) body += keys.map(k => `M${(k / 2).toFixed(1)} ${py(Math.min(0, hi)).toFixed(1)}V${py(cols.get(k)!.max).toFixed(1)}`).join("");
        else body += "M" + keys.map(k => { const e = cols.get(k)!, x = (k / 2).toFixed(1); return `${x} ${py(e.first).toFixed(1)}L${x} ${py(e.min).toFixed(1)}L${x} ${py(e.max).toFixed(1)}L${x} ${py(e.last).toFixed(1)}`; }).join("L");
        body = `<path d="${body}" fill="none" stroke="#000" stroke-width="0.8" stroke-linejoin="round"/>`;
        if (opts.labelPeaks && s.peaks?.length) {
            const step = Math.abs(xb - xa) / 8;
            for (const p of s.peaks.slice(0, 40)) {
                const i = nearestIndex(s.x, p), x = px(p), y = py(s.y[i]);
                const ty = s.invertPeaks ? Math.min(mt + ph - 2, y + 12) : Math.max(mt + 8, y - 4);
                body += `<text x="${x.toFixed(1)}" y="${ty.toFixed(1)}" font-size="8" text-anchor="middle" ${s.invertPeaks ? "" : `transform="rotate(-90 ${x.toFixed(1)} ${ty.toFixed(1)})" text-anchor="start"`}>${fmtTick(p, step / 10)}</text>`;
            }
        }
    } else {
        xa = s.f2[0]; xb = s.f2[1];
        const ya = s.f1[1], yb = s.f1[0];          // F1 nach unten zunehmend (Konvention)
        // Positive Höhenlinien als Punktraster: Pixel über Schwellen
        let max = 0;
        for (const v of s.data) if (v > max) max = v;
        const gw = Math.min(400, s.n2), gh = Math.min(300, s.n1);
        const levels = [0.04, 0.08, 0.16, 0.32, 0.64].map(k => k * max);
        let rects = "";
        const cw = pw / gw, chh = ph / gh;
        for (let r = 0; r < gh; r++) for (let c = 0; c < gw; c++) {
            const i1 = Math.floor(r * s.n1 / gh), i2 = Math.floor(c * s.n2 / gw);
            const v = s.data[i1 * s.n2 + i2];
            const lv = levels.filter(l => v >= l).length;
            if (lv) rects += `<rect x="${(ml + c * cw).toFixed(1)}" y="${(mt + (gh - 1 - r) * chh).toFixed(1)}" width="${(cw + 0.2).toFixed(2)}" height="${(chh + 0.2).toFixed(2)}" fill-opacity="${(0.25 + lv * 0.15).toFixed(2)}"/>`;
        }
        body = `<g fill="#1f3a8a">${rects}</g>`;
        // F1-Achse rechts
        for (const t of ticks(ya, yb, 6)) {
            const y = mt + (t.v - yb) / (ya - yb) * ph;
            body += `<line x1="${ml + pw}" x2="${ml + pw + 4}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#000" stroke-width="0.6"/><text x="${ml + pw + 6}" y="${(y + 3).toFixed(1)}" font-size="9">${fmtTick(t.v, t.step)}</text>`;
        }
        body += `<text x="${W - 4}" y="${mt + ph / 2}" font-size="10" text-anchor="middle" transform="rotate(90 ${W - 4} ${mt + ph / 2})">${X(s.yLabel)}</text>`;
        body = `<rect x="${ml}" y="${mt}" width="${pw}" height="${ph}" fill="none" stroke="#000" stroke-width="0.6"/>` + body;
    }
    // x-Achse
    let axis = `<line x1="${ml}" x2="${ml + pw}" y1="${mt + ph}" y2="${mt + ph}" stroke="#000" stroke-width="0.8"/>`;
    for (const t of ticks(xa, xb)) {
        const x = ml + (t.v - xa) / (xb - xa) * pw;
        axis += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${mt + ph}" y2="${mt + ph + 4}" stroke="#000" stroke-width="0.8"/><text x="${x.toFixed(1)}" y="${mt + ph + 15}" font-size="10" text-anchor="middle">${fmtTick(t.v, t.step)}</text>`;
    }
    axis += `<text x="${ml + pw / 2}" y="${H - 6}" font-size="11" text-anchor="middle">${X(s.xLabel)}</text>`;
    const title = opts.title ? `<text x="${ml}" y="16" font-size="12" font-weight="600">${X(opts.title)}</text>` : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Arial, Helvetica, sans-serif"><rect width="100%" height="100%" fill="#fff"/>${title}${body}${axis}</svg>`;
}
function nearestIndex(xs: number[], v: number) { let b = 0; for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - v) < Math.abs(xs[b] - v)) b = i; return b; }
