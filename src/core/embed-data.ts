// src/core/embed-data.ts
// Chemable-Daten im kopierten Bild (Träger siehe embed-image.ts: iTXt-Block und Alphakanal im PNG,
// <desc id="chemable-data"> im SVG). Damit lässt sich ein Bild aus Word, LibreOffice oder ONLYOFFICE wieder
// in Chemable einfügen und bearbeiten, und die Office-Erweiterungen erkennen ihre Strukturen.
import { clipboard } from "electron";
import { alphaExtract, payloadJsonFromImage, svgData } from "./embed-image";
export { crc32, pngChunk, pngWithPayload, payloadFromPng, alphaEmbed } from "./embed-image";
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

// Beliebige Bilddaten (PNG, anderes Rasterbild oder SVG) -> Chemable-Daten
export function payloadFromImage(bytes: Buffer): EmbedPayload | null {
    return payloadFromJson(payloadJsonFromImage(bytes));
}
function payloadFromJson(json: string | null): EmbedPayload | null {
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
    for (const f of ["image/png", "PNG", "public.png", "image/svg+xml", "public.svg-image", "image/bmp", "image/jpeg"])
        if (formats.includes(f)) { const p = tryBuf(f); if (p) return p; }
    const html = clipboard.readHTML() || "";
    for (const m of html.matchAll(/src="data:image\/([\w.+-]+);base64,([^"]+)"/g)) {
        const p = payloadFromImage(Buffer.from(m[2], "base64"));
        if (p) return p;
    }
    // Bild, das ein anderes Programm (neu kodiert) kopiert hat: Daten im Alphakanal
    try { const img = clipboard.readImage(); if (!img.isEmpty()) return payloadFromJson(alphaExtract(img.toBitmap())); } catch { /* kein Bild */ }
    return null;
}
