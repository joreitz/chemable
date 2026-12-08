// src/core/office-clipboard.ts
// Strukturen für Word, LibreOffice & Co.: Bild in Druckgröße (Beschriftung ≈ 9 pt, wie in der Druckansicht),
// hochaufgelöst (768 dpi) mit DPI-Angabe im PNG, damit es nicht riesig eingefügt wird; Hintergrund weiß oder transparent
// (Styles → "PNG transparent"). Dazu SVG als Vektorgrafik (Office 365, LibreOffice, Inkscape).
import { clipboard, nativeImage } from "electron";
import { state } from "../state";
import { uiState } from "./ui-state";
import { generateSVG } from "../export";
import { alphaEmbed, crc32, payloadFromSvg, pngWithPayload } from "./embed-data";

// Bildpunkte pro Druck-Pixel (96 dpi): 8 → 768 dpi, scharf auch stark vergrößert und im Druck.
// Sehr große Zeichnungen etwas weniger, damit das Bild handlich bleibt (höchstens ~12 Megapixel).
const PX = 8, MAX_PIXELS = 12e6;
export const pxFor = (w: number, h: number) => Math.max(2, Math.min(PX, Math.sqrt(MAX_PIXELS / Math.max(1, w * h))));
export const printScale = () => Math.min(1, 12 / (uiState.currentFontSize || 16));

// w, h: Druckgröße in px (96 dpi); payload: Chemable-Daten (stecken auch im PNG und SVG)
export interface Rendered { svg: string; png: Buffer; dataUrl: string; w: number; h: number; widthMm: number; heightMm: number; payload: string | null }

// --- PNG: Auflösung (pHYs) eintragen ---
export function pngWithDpi(png: Buffer, dpi: number): Buffer {
    const ppm = Math.round(dpi / 0.0254);
    const body = Buffer.alloc(13);
    body.write("pHYs", 0, "ascii"); body.writeUInt32BE(ppm, 4); body.writeUInt32BE(ppm, 8); body[12] = 1;   // Einheit: Meter
    const chunk = Buffer.alloc(4 + 13 + 4);
    chunk.writeUInt32BE(9, 0); body.copy(chunk, 4); chunk.writeUInt32BE(crc32(body), 17);
    // Signatur (8) + IHDR (25), dann neues pHYs; ein vorhandenes pHYs fällt weg
    const parts: Buffer[] = [png.subarray(0, 33), chunk];
    let i = 33;
    while (i + 8 <= png.length) {
        const len = png.readUInt32BE(i), type = png.toString("ascii", i + 4, i + 8), end = i + 12 + len;
        if (type !== "pHYs") parts.push(png.subarray(i, end));
        i = end;
    }
    return Buffer.concat(parts);
}

// Auswahl (sonst alles) als SVG und PNG in Druckgröße
export async function renderForOffice(opts: { all?: boolean } = {}): Promise<Rendered | null> {
    const sel = opts.all ? new Set<number>() : state.getSelectedAtomIds();
    if (!state.getAtoms().length && !state.getGraphics().length) return null;
    const svg0 = generateSVG(state.getAtoms(), state.getBonds(), sel, uiState.currentFontSize);
    const m = svg0.match(/<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/);
    if (!svg0 || !m) return null;
    const k = printScale(), w = parseFloat(m[1]) * k, h = parseFloat(m[2]) * k;
    // Druckgröße in pt eintragen (viewBox bleibt), damit Office die Vektorgrafik richtig groß einsetzt
    let svg = svg0.replace(/(<svg[^>]*\s)width="[\d.]+"([^>]*\s)height="[\d.]+"/, `$1width="${(w * 0.75).toFixed(2)}pt"$2height="${(h * 0.75).toFixed(2)}pt"`);
    const im = new Image();
    im.src = "data:image/svg+xml;base64," + Buffer.from(svg0, "utf8").toString("base64");
    await im.decode();
    const cv = document.createElement("canvas");
    const px = pxFor(w, h);
    cv.width = Math.max(1, Math.round(w * px)); cv.height = Math.max(1, Math.round(h * px));
    const ctx = cv.getContext("2d")!;
    if (!uiState.exportTransparent) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height); }
    ctx.drawImage(im, 0, 0, cv.width, cv.height);
    const widthMm = w * 25.4 / 96, heightMm = h * 25.4 / 96;
    const payload = payloadFromSvg(svg0, { widthMm, heightMm });
    // Daten auch in den Pixeln (unterstes Alpha-Bit): bleiben erhalten, wenn Office das Bild neu kodiert
    if (payload) {
        const id = ctx.getImageData(0, 0, cv.width, cv.height);
        if (alphaEmbed(id.data, payload)) ctx.putImageData(id, 0, 0);
    }
    // Im SVG dieselben vollständigen Daten wie im PNG (LibreOffice behält SVGs unverändert)
    if (payload) svg = svg.replace(/<desc id="chemable-data">[\s\S]*?<\/desc>/, () =>
        `<desc id="chemable-data">${payload.replace(/</g, "\\u003c").replace(/&/g, "\\u0026")}</desc>`);
    let png = pngWithDpi(Buffer.from(cv.toDataURL("image/png").split(",")[1], "base64"), 96 * cv.width / w);
    if (payload) png = pngWithPayload(png, payload);
    return { svg, png, dataUrl: "data:image/png;base64," + png.toString("base64"), w, h, widthMm, heightMm, payload };
}

const fmt = (os: NodeJS.Platform, kind: "png" | "svg") =>
    os === "win32" ? (kind === "png" ? "PNG" : "image/svg+xml")
  : os === "darwin" ? (kind === "png" ? "public.png" : "public.svg-image")
  : (kind === "png" ? "image/png" : "image/svg+xml");

// Nur das Bild im Format, das Office selbst benutzt ("PNG" mit DPI) – Word nimmt dann nicht den HTML-Weg
export async function copyForWord(): Promise<boolean> {
    const r = await renderForOffice(); if (!r) return false;
    clipboard.writeBuffer(fmt(process.platform, "png"), r.png);
    return true;
}

// Vektorgrafik (Office 365, LibreOffice, Inkscape)
export async function copyAsSvg(): Promise<boolean> {
    const r = await renderForOffice(); if (!r) return false;
    clipboard.writeBuffer(fmt(process.platform, "svg"), Buffer.from(r.svg, "utf8"));
    return true;
}

// Strg+C: alles zugleich – HTML-Bild (LibreOffice, ELNs, Mail) in Druckgröße, Bitmap und Text
export async function writeDefaultClipboard(text: string) {
    const r = await renderForOffice(); if (!r) return;
    clipboard.write({
        ...(text ? { text } : {}),
        // Kommentar: SVG mit Daten für die LibreOffice-Erweiterung (Strg+V fügt dann eine bearbeitbare Struktur ein)
        html: `<html><body><!--chemable-svg:${Buffer.from(r.svg, "utf8").toString("base64")}-->` +
              `<img src="${r.dataUrl}" width="${Math.round(r.w)}" height="${Math.round(r.h)}"></body></html>`,
        image: nativeImage.createFromBuffer(r.png),
    });
}
