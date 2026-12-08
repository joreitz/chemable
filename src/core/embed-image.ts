// src/core/embed-image.ts
// Chemable-Daten in Bildern, ohne Abhängigkeiten zum Editor (läuft auch im Hauptprozess, für die Office-Brücke).
// Zwei Träger:
//  - iTXt-Block "chemable" im PNG (zlib) – bleibt erhalten, solange ein Programm die Bilddatei unverändert lässt
//  - unterstes Bit des Alphakanals – überlebt Programme, die das Bild neu kodieren (ONLYOFFICE rendert Bilder
//    für Plugins neu, LibreOffice speichert eingefügte PNGs neu). Ändert die Deckkraft um höchstens 1/255.
// SVG: <desc id="chemable-data"> mit dem JSON.
import * as zlib from "zlib";
import { nativeImage } from "electron";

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
export const isPng = (b: Buffer) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47;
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

// --- Daten im Alphakanal ---
// Bitfolge (höchstes Bit zuerst) in den untersten Alpha-Bits der Pixel, zeilenweise ab oben links:
// "CHM1", Länge (4 Bytes), zlib-Daten, CRC32 der zlib-Daten. px: RGBA oder BGRA, Alpha an Stelle 3.
const STEGO_MAGIC = 0x43484d31;
export function alphaEmbed(px: Uint8Array | Uint8ClampedArray, json: string): boolean {
    const body = zlib.deflateSync(Buffer.from(json, "utf8"), { level: 9 });
    const bytes = Buffer.alloc(body.length + 12);
    bytes.writeUInt32BE(STEGO_MAGIC, 0); bytes.writeUInt32BE(body.length, 4);
    body.copy(bytes, 8); bytes.writeUInt32BE(crc32(body), body.length + 8);
    if (bytes.length * 8 > px.length / 4) return false;
    let p = 3;
    for (const b of bytes) for (let k = 7; k >= 0; k--, p += 4) px[p] = (px[p] & 0xfe) | ((b >> k) & 1);
    return true;
}
export function alphaExtract(px: Uint8Array | Uint8ClampedArray): string | null {
    const pixels = px.length / 4;
    const byteAt = (j: number) => { let v = 0; for (let k = 0, p = j * 32 + 3; k < 8; k++, p += 4) v = (v << 1) | (px[p] & 1); return v; };
    const u32 = (j: number) => ((byteAt(j) << 24) | (byteAt(j + 1) << 16) | (byteAt(j + 2) << 8) | byteAt(j + 3)) >>> 0;
    if (pixels < 12 * 8 || u32(0) !== STEGO_MAGIC) return null;
    const len = u32(4);
    if (len < 1 || (len + 12) * 8 > pixels) return null;
    const body = Buffer.alloc(len);
    for (let j = 0; j < len; j++) body[j] = byteAt(8 + j);
    if (crc32(body) !== u32(8 + len)) return null;
    try { return zlib.inflateSync(body).toString("utf8"); } catch { return null; }
}
// PNG (oder anderes Rasterbild) dekodieren und im Alphakanal nachsehen
export function payloadFromPixels(bytes: Buffer): string | null {
    try {
        const img = nativeImage.createFromBuffer(bytes);
        if (img.isEmpty()) return null;
        return alphaExtract(img.toBitmap());          // BGRA, Alpha an Stelle 3
    } catch { return null; }
}

export const svgData = (svg: string) => svg.match(/<desc id="chemable-data">([\s\S]*?)<\/desc>/)?.[1] ?? null;

// Beliebige Bilddaten (PNG, anderes Rasterbild oder SVG) -> JSON der Chemable-Daten
export function payloadJsonFromImage(bytes: Buffer): string | null {
    if (isPng(bytes)) return payloadFromPng(bytes) ?? payloadFromPixels(bytes);
    const head = bytes.subarray(0, 512).toString("utf8");
    if (/<svg|<\?xml/.test(head)) return svgData(bytes.toString("utf8"));
    return payloadFromPixels(bytes);
}
// data:-URL oder base64
export function bytesFromDataUrl(s: string): Buffer | null {
    const m = s.match(/^data:[^;,]*(;base64)?,([\s\S]*)$/);
    if (!m) return null;
    return m[1] ? Buffer.from(m[2], "base64") : Buffer.from(decodeURIComponent(m[2]), "utf8");
}
