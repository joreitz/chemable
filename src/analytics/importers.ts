// src/analytics/importers.ts
// Datei → Eintrag: erkennt das Format, liest Parameter und Peaks, kopiert die Datei in den Projektordner
// und legt ein Vorschaubild an (Spektrum als SVG, PDF-Seite 1 als PNG). Plugins können eigene Importer anmelden.
import * as fs from "fs";
import * as path from "path";
import { pathToFileURL } from "url";
import { AttachedFile, CompoundData } from "./model";
import { parseJcamp, readBruker, isBrukerDir, readEpr, readXY, spectrumSvg, Spectrum, pickPeaks, Spectrum1D } from "./spectra";
import { copyIn, writeIn } from "./store";

export interface ImportResult {
    method?: string;                                   // erkannte Methode (sonst fragt die Oberfläche)
    values: Record<string, string | string[][]>;       // erkannte Werte
    file: AttachedFile;
    message?: string;                                  // Hinweis für den Nutzer
}
export interface Importer {
    id: string; label: string;
    test: (p: string) => boolean;
    // Liest die Datei; copy/write legen Dateien im Ordner der Verbindung ab
    run: (p: string, io: { copy: (src: string) => string; write: (name: string, data: string | Buffer) => string }) => Promise<Omit<ImportResult, "file"> & { file: Partial<AttachedFile> & { file: string } }>;
}
const plugins: Importer[] = [];
export function registerImporter(i: Importer) { plugins.push(i); }

const ext = (p: string) => path.extname(p).toLowerCase();
export const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"];
export const ACCEPTED = [".jdx", ".dx", ".jcamp", ".dsc", ".dta", ".csv", ".txt", ".asc", ".xy", ".pdf", ".mnova", ".zip", ...IMAGE_EXT];

// ¹³C-Signale der deuterierten Lösungsmittel weglassen
const SOLVENT_13C: [RegExp, number[]][] = [[/cdcl3|chloroform/i, [77.16]], [/dmso/i, [39.52]], [/cd3od|methanol/i, [49.0]], [/c6d6|benzene/i, [128.06]],
    [/acetone/i, [29.84, 206.26]], [/cd2cl2|dichloromethane/i, [53.84]], [/cd3cn|acetonitrile/i, [1.32, 118.26]], [/thf/i, [25.31, 67.21]], [/toluene/i, [20.43, 125.13, 127.96, 128.87, 137.48]]];
function withoutSolvent(peaks: number[], solvent: string): number[] {
    const sol = SOLVENT_13C.find(([re]) => re.test(solvent))?.[1] ?? [];
    return peaks.filter(p => !sol.some(q => Math.abs(p - q) < 0.4));
}
const fix = (v: number, d: number) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);

export async function importPath(d: CompoundData, p: string): Promise<ImportResult> {
    const io = { copy: (src: string) => copyIn(d, src), write: (name: string, data: string | Buffer) => writeIn(d, name, data) };
    for (const imp of plugins) if (imp.test(p)) {
        const r = await imp.run(p, io);
        return { ...r, file: { original: p, kind: "other", ...r.file } };
    }
    const stem = path.basename(p).replace(/\.[^.]+$/, "");
    const preview = (s: Spectrum, title?: string) => io.write(`${stem}.preview.svg`, spectrumSvg(s, { title, labelPeaks: s.kind === "1d" && !!s.peaks?.length && s.xLabel.startsWith("ν̃") }));

    // --- Bruker TopSpin-Ordner ---
    if (isBrukerDir(p)) {
        const s = readBruker(p);
        if (!s) throw new Error("No processed data in this TopSpin folder (pdata/1 with 1r or 2rr). Process the spectrum in TopSpin first.");
        const exp = fs.existsSync(path.join(p, "procs")) ? path.resolve(p, "..", "..") : p;
        const name = `${path.basename(path.dirname(exp))}-${path.basename(exp)}`;
        const file = copyIn(d, exp, name);
        const pr = s.params;
        const values: Record<string, string | string[][]> = { freq: pr.freq, solvent: pr.solvent, temp: pr.temp };
        let method: string;
        if (s.kind === "2d") { method = "nmr-2d"; values.experiment = pr.experiment; }
        else if (pr.nucleus === "1H") method = "nmr-1h";
        else if (pr.nucleus === "13C") {
            method = "nmr-13c";
            const peaks = withoutSolvent(s.peaks?.length ? s.peaks : pickPeaks(s, 0.04, 40), pr.solvent);
            values.peaks = peaks.map(v => [fix(v, 1), "", "", "", ""]);
        } else { method = "nmr-x"; values.nucleus = pr.nucleus; }
        const title = s.kind === "2d" ? `${pr.experiment} (${pr.freq} MHz, ${pr.solvent})` : `${pr.nucleus} NMR (${pr.freq} MHz, ${pr.solvent})`;
        return { method, values, file: { file, original: p, kind: "bruker", preview: preview(s, title), caption: title },
                 message: method === "nmr-1h" ? `Read ${name}. For the signal list paste the multiplet report from MestReNova or TopSpin.` : undefined };
    }

    const e = ext(p);
    if ([".jdx", ".dx", ".jcamp"].includes(e)) {
        const s = parseJcamp(fs.readFileSync(p, "latin1"));
        if (!s) throw new Error("This JCAMP-DX file has no readable data.");
        const file = io.copy(p);
        const pr = s.params, type = (pr.DATATYPE ?? "").toUpperCase();
        const values: Record<string, string | string[][]> = {};
        let method: string | undefined;
        if (/NMR/.test(type)) {
            const nuc = (pr[".OBSERVENUCLEUS"] ?? "").replace(/[\^<>]/g, "");
            const sf = parseFloat(pr[".OBSERVEFREQUENCY"] ?? "");
            if (sf) values.freq = String(Math.round(sf));
            if (pr[".SOLVENTNAME"]) values.solvent = pr[".SOLVENTNAME"];
            method = nuc === "1H" ? "nmr-1h" : nuc === "13C" ? "nmr-13c" : "nmr-x";
            if (method === "nmr-x") values.nucleus = nuc;
            if (method === "nmr-13c") values.peaks = withoutSolvent(pickPeaks(s, 0.04, 40), String(values.solvent ?? "")).map(v => [fix(v, 1), "", "", "", ""]);
        } else if (/INFRARED|IR/.test(type) || s.xLabel.startsWith("ν̃")) {
            method = "ir";
            values.bands = (s.peaks ?? []).map(v => [String(Math.round(v)), "", ""]);
        } else if (/MASS/.test(type)) {
            method = "ms";
            const top = s.x.map((x, i) => ({ x, y: s.y[i] })).sort((a, b) => b.y - a.y).slice(0, 12);
            const max = top[0]?.y || 1;
            values.peaks = top.sort((a, b) => b.x - a.x).map(q => [fix(q.x, 1).replace(/\.0$/, ""), String(Math.round(q.y / max * 100)), ""]);
        } else if (/UV|VIS/.test(type)) {
            method = "uvvis";
            values.bands = pickPeaks(s, 0.1, 6).map(v => [String(Math.round(v)), ""]);
        } else if (/CD|CIRCULAR/.test(type)) method = "cd";
        return { method, values, file: { file, original: p, kind: "jcamp", preview: preview(s, pr.TITLE), caption: pr.TITLE } };
    }
    if ([".dsc", ".dta"].includes(e)) {
        const s = readEpr(p);
        if (!s) throw new Error("EPR data needs both files: .DSC and .DTA with the same name.");
        const other = p.replace(/\.(dsc|dta)$/i, m => m === ".DSC" ? ".DTA" : m === ".DTA" ? ".DSC" : m === ".dsc" ? ".dta" : ".dsc");
        const file = io.copy(p);
        try { io.copy(other); } catch { /* zweite Datei fehlt */ }
        return { method: "epr", values: { band: parseFloat(s.params.freq) > 8 && parseFloat(s.params.freq) < 12 ? "X-band" : parseFloat(s.params.freq) > 30 && parseFloat(s.params.freq) < 40 ? "Q-band" : "",
                 freq: s.params.freq ? fix(parseFloat(s.params.freq), 2) : "", temp: s.params.temp, g: s.params.g ?? "" },
                 file: { file, original: p, kind: "epr", preview: preview(s, "EPR") }, message: s.params.g ? `g at the zero crossing: ${s.params.g} – please check.` : undefined };
    }
    if ([".csv", ".txt", ".asc", ".xy"].includes(e)) {
        const s = readXY(fs.readFileSync(p, "utf8"));
        const file = io.copy(p);
        if (!s) return { values: {}, file: { file, original: p, kind: "other" } };
        return { values: {}, file: { file, original: p, kind: "csv", preview: preview(s) } };
    }
    if (IMAGE_EXT.includes(e)) {
        const file = io.copy(p);
        return { values: {}, file: { file, original: p, kind: e === ".svg" ? "svg" : "image", preview: file } };
    }
    if (e === ".pdf") {
        const file = io.copy(p);
        let prev: string | undefined;
        try { prev = io.write(`${stem}.preview.png`, await pdfFirstPage(p)); } catch (err) { console.warn("PDF preview failed:", err); }
        return { values: {}, file: { file, original: p, kind: "pdf", preview: prev } };
    }
    if (e === ".mnova") {
        const file = io.copy(p);
        return { values: {}, file: { file, original: p, kind: "mnova" },
                 message: "MestReNova files cannot be read directly. Attached; paste the multiplet report (Copy as text) or export a PDF/PNG of the spectrum." };
    }
    const file = io.copy(p);
    return { values: {}, file: { file, original: p, kind: "other" } };
}

// Spektrum neu zeichnen (z. B. nachdem Peaks dazugekommen sind)
export function spectrumFor(p: string): Spectrum | null {
    try {
        if (isBrukerDir(p)) return readBruker(p);
        const e = ext(p);
        if ([".jdx", ".dx", ".jcamp"].includes(e)) return parseJcamp(fs.readFileSync(p, "latin1"));
        if ([".dsc", ".dta"].includes(e)) return readEpr(p);
        if ([".csv", ".txt", ".asc", ".xy"].includes(e)) return readXY(fs.readFileSync(p, "utf8"));
    } catch { /* nicht lesbar */ }
    return null;
}
export type { Spectrum1D };

// --- PDF: Seite 1 als PNG (pdf.js) ---
let pdfjs: any = null;
async function loadPdfjs() {
    if (pdfjs) return pdfjs;
    const dir = path.dirname(require.resolve("pdfjs-dist/package.json"));
    const dynImport = new Function("u", "return import(u)") as (u: string) => Promise<any>;
    pdfjs = await dynImport(pathToFileURL(path.join(dir, "build", "pdf.mjs")).href);
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(dir, "build", "pdf.worker.mjs")).href;
    return pdfjs;
}
export async function pdfFirstPage(p: string, scale = 2): Promise<Buffer> {
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(fs.readFileSync(p)), isEvalSupported: false }).promise;
    try {
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale });
        const cv = document.createElement("canvas");
        cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        const ctx = cv.getContext("2d")!;
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: vp, canvas: cv }).promise;
        return Buffer.from(cv.toDataURL("image/png").split(",")[1], "base64");
    } finally { try { await doc.cleanup?.(); await doc.loadingTask?.destroy?.(); } catch { /* egal */ } }
}
