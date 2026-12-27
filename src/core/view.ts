// src/core/view.ts
// Ansicht der Zeichenfläche: Verschiebung (panX/panY, Bildschirm-Pixel) und Zoom.
// Bildschirm = Zeichnung * zoom + pan. Alle Umrechnungen zwischen Maus und Zeichnung laufen hierüber.
import { uiState } from "./ui-state";

export const MIN_ZOOM = 0.1, MAX_ZOOM = 8;
const listeners: (() => void)[] = [];
export function onViewChange(fn: () => void) { listeners.push(fn); }
const changed = () => listeners.forEach(fn => fn());

const board = () => document.getElementById("chemBoard") as HTMLCanvasElement | null;

// Größe der Oberfläche (View → Interface size): Seitenzoom von Electron. Die Zeichenfläche gleicht ihn aus
// (CSS-Zoom 1/z, Bitmap z-mal größer), damit Moleküle gleich groß und scharf bleiben. Fenster-Pixel * z = Canvas-Pixel.
let uiZ = 1;
export const uiZoom = () => uiZ;
const UI_KEY = "chemable-ui-scale";
function webFrame(): any { try { return require("electron").webFrame; } catch { return null; } }
export function setUiZoom(z: number) {
    z = Math.max(0.7, Math.min(1.6, Math.round(z * 100) / 100));
    try { localStorage.setItem(UI_KEY, String(z)); } catch { /* egal */ }
    webFrame()?.setZoomFactor(z);
    syncUiZoom();
}
// Nach dem Start und bei jeder Größenänderung (auch Seitenzoom von außen) aufrufen
export function syncUiZoom() {
    const wf = webFrame();
    if (wf && !syncUiZoom.started) {
        syncUiZoom.started = true;
        const saved = parseFloat(localStorage.getItem(UI_KEY) ?? "");
        if (saved > 0 && Math.abs(saved - wf.getZoomFactor()) > 0.001) wf.setZoomFactor(saved);
    }
    uiZ = wf?.getZoomFactor() || 1;
    const cv = board();
    if (cv) (cv.style as any).zoom = String(1 / uiZ);
}
syncUiZoom.started = false;

// Maus (clientX/Y) -> Zeichnung
export function toWorld(clientX: number, clientY: number, canvas?: HTMLCanvasElement | null): { x: number; y: number } {
    const r = (canvas ?? board())?.getBoundingClientRect();
    return { x: ((clientX - (r?.left ?? 0)) * uiZ - uiState.panX) / uiState.zoom, y: ((clientY - (r?.top ?? 0)) * uiZ - uiState.panY) / uiState.zoom };
}
// Zeichnung -> Fensterkoordinaten (für Eingabefelder über dem Canvas)
export function toClient(x: number, y: number, canvas?: HTMLCanvasElement | null): { x: number; y: number } {
    const r = (canvas ?? board())?.getBoundingClientRect();
    return { x: (x * uiState.zoom + uiState.panX) / uiZ + (r?.left ?? 0), y: (y * uiState.zoom + uiState.panY) / uiZ + (r?.top ?? 0) };
}
// Bildschirm-Pixel als Länge in der Zeichnung (Klick-Toleranzen bleiben beim Zoomen gleich groß)
export const px = (n: number) => n / uiState.zoom;

// Mitte des sichtbaren Bereichs in Zeichnungskoordinaten
export function viewCenter(canvas?: HTMLCanvasElement | null): { x: number; y: number } {
    const cv = canvas ?? board();
    const w = cv ? cv.clientWidth : 800, h = cv ? cv.clientHeight : 600;
    return { x: (w / 2 - uiState.panX) / uiState.zoom, y: (h / 2 - uiState.panY) / uiState.zoom };
}

// Punkt der Zeichnung an eine Bildschirmstelle (Canvas-Pixel) legen
export function placeAt(x: number, y: number, sx: number, sy: number) {
    uiState.panX = sx - x * uiState.zoom;
    uiState.panY = sy - y * uiState.zoom;
}
export function centerOn(x: number, y: number, canvas?: HTMLCanvasElement | null) {
    const cv = canvas ?? board();
    placeAt(x, y, (cv ? cv.clientWidth : 800) / 2, (cv ? cv.clientHeight : 600) / 2);
}

// Zoom um einen festen Bildschirmpunkt (Canvas-Pixel): der Punkt unter der Maus bleibt stehen
export function zoomAt(factor: number, sx?: number, sy?: number) {
    const cv = board();
    sx ??= (cv ? cv.clientWidth : 800) / 2;
    sy ??= (cv ? cv.clientHeight : 600) / 2;
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, uiState.zoom * factor));
    if (z === uiState.zoom) return;
    const wx = (sx - uiState.panX) / uiState.zoom, wy = (sy - uiState.panY) / uiState.zoom;
    uiState.zoom = Math.abs(z - 1) < 1e-3 ? 1 : z;
    placeAt(wx, wy, sx, sy);
    changed();
}
export function setZoom(z: number) { zoomAt(z / uiState.zoom); }
export function resetZoom() { setZoom(1); }

// Ganze Zeichnung (Begrenzungsrechteck in Zeichnungskoordinaten) einpassen, höchstens 100 %
export function fitBounds(minX: number, minY: number, maxX: number, maxY: number, margin = 60) {
    const cv = board();
    const w = cv ? cv.clientWidth : 800, h = cv ? cv.clientHeight : 600;
    const z = Math.min(1, (w - 2 * margin) / Math.max(1, maxX - minX), (h - 2 * margin) / Math.max(1, maxY - minY));
    uiState.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    centerOn((minX + maxX) / 2, (minY + maxY) / 2);
    changed();
}
