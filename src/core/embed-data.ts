// src/core/embed-data.ts
// Chemable-Daten im kopierten Bild: als komprimierter iTXt-Block "chemable" im PNG und (wie beim SVG-Export)
// als <desc id="chemable-data"> im SVG. Damit lässt sich ein Bild aus Word, LibreOffice oder ONLYOFFICE wieder
// in Chemable einfügen und bearbeiten, und die Office-Erweiterungen erkennen ihre Strukturen.
import * as zlib from "zlib";
import { clipboard } from "electron";
import { uiState } from "./ui-state";
import type { Atom, Bond } from "../types";

export interface EmbedPayload {
    chemable: 1;
    atoms: Atom[]; bonds: Bond[]; graphics: any[]; structures?: any[];
    style?: Record<string, unknown>;
    widthMm?: number; heightMm?: number;          // Druckgröße beim Export
}

// Zeichenstil, mit dem das Bild entstand – beim Bearbeiten wieder gleich aussehen
const STYLE_FIELDS = ["currentFontSize", "currentBondLength", "globalLineWidth", "globalBondSpacing",
                      "globalFontFamily", "globalColor", "atomPadding", "labelHalo"] as const;
export const styleSnapshot = () => Object.fromEntries(STYLE_FIELDS.map(k => [k, (uiState as any)[k]]));
export function applyStyle(s: Record<string, unknown> | undefined) {
    if (!s) return;
    for (const k of STYLE_FIELDS) if (s[k] !== undefined && typeof s[k] === typeof (uiState as any)[k]) (uiState as any)[k] = s[k];
}

// Daten aus dem SVG des Exports (dieselben wie beim "Export as SVG") plus Stil und Druckgröße
export function payloadFromSvg(svg: string, extra: Partial<EmbedPayload> = {}): string | null {
    const raw = svgData(svg);
    if (!raw) return null;
    try { return JSON.stringify({ chemable: 1, ...JSON.parse(raw), style: styleSnapshot(), ...extra }); }
    catch { return null; }
}
const svgData = (svg: string) => svg.match(/<desc id="chemable-data">([\s\S]*?)<\/desc>/)?.[1] ?? null;

// --- PNG-Blöcke ---
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
})();
export function crc32(buf: Uint8Array): number {
    let c = 0xffffffff;
    for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
export function pngChunk(type: string, data: Buffer): Buffer {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
}
function* chunks(png: Buffer) {
    let i = 8;
    while (i + 12 <= png.length) {
        const len = png.readUInt32BE(i), type = png.toString("ascii", i + 4, i + 8);
        yield { type, start: i, end: i + 12 + len, data: png.subarray(i + 8, i + 8 + len) };
        i += 12 + len;
    }
}
const isPng = (b: Buffer) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47;
const KEYWORD = "chemable";

// iTXt: Schlüsselwort \0, komprimiert (1), Methode (0), Sprache \0, übersetztes Schlüsselwort \0, Text (zlib, UTF-8)
export function pngWithPayload(png: Buffer, json: string): Buffer {
    if (!isPng(png)) return png;
    const head = Buffer.from(KEYWORD + "\0", "latin1");
    const chunk = pngChunk("iTXt", Buffer.concat([head, Buffer.from([1, 0, 0, 0]), zlib.deflateSync(Buffer.from(json, "utf8"))]));
    const parts: Buffer[] = [png.subarray(0, 8)];
    for (const c of chunks(png)) {
        if (c.type === "iTXt" && c.data.toString("latin1", 0, KEYWORD.length + 1) === KEYWORD + "\0") continue;   // alte Daten
        if (c.type === "IEND") parts.push(chunk);
        parts.push(png.subarray(c.start, c.end));
    }
    return Buffer.concat(parts);
}
export function payloadFromPng(png: Buffer): string | null {
    if (!isPng(png)) return null;
    for (const c of chunks(png)) {
        if (c.type !== "iTXt" || c.data.toString("latin1", 0, KEYWORD.length + 1) !== KEYWORD + "\0") continue;
        let i = KEYWORD.length + 1;
        const compressed = c.data[i] === 1; i += 2;
        i = c.data.indexOf(0, i) + 1;               // Sprache
        i = c.data.indexOf(0, i) + 1;               // übersetztes Schlüsselwort
        const text = c.data.subarray(i);
        try { return (compressed ? zlib.inflateSync(text) : text).toString("utf8"); } catch { return null; }
    }
    return null;
}

// Beliebige Bilddaten (PNG oder SVG) -> Chemable-Daten
export function payloadFromImage(bytes: Buffer): EmbedPayload | null {
    const json = isPng(bytes) ? payloadFromPng(bytes) : svgData(bytes.toString("utf8"));
    if (!json) return null;
    try {
        const d = JSON.parse(json);
        return Array.isArray(d.atoms) && Array.isArray(d.bonds) ? { chemable: 1, graphics: [], ...d } : null;
    } catch { return null; }
}

// Zwischenablage: PNG, SVG oder ein HTML-Bild (data-URL) mit Chemable-Daten
export function payloadFromClipboard(): EmbedPayload | null {
    const formats = clipboard.availableFormats();
    const tryBuf = (f: string) => { try { return payloadFromImage(Buffer.from(clipboard.readBuffer(f))); } catch { return null; } };
    for (const f of ["image/png", "PNG", "public.png", "image/svg+xml", "public.svg-image"])
        if (formats.includes(f)) { const p = tryBuf(f); if (p) return p; }
    const html = clipboard.readHTML() || "";
    for (const m of html.matchAll(/src="data:image\/(png|svg\+xml);base64,([^"]+)"/g)) {
        const p = payloadFromImage(Buffer.from(m[2], "base64"));
        if (p) return p;
    }
    return null;
}
