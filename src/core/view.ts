// src/core/view.ts
// Ansicht der Zeichenfläche: Umrechnung zwischen Bildschirm (CSS-Pixel im Canvas) und Zeichnung.
import { uiState } from "./ui-state";

// Mitte des sichtbaren Bereichs in Zeichnungskoordinaten
export function viewCenter(canvas?: HTMLCanvasElement | null): { x: number; y: number } {
    const cv = canvas ?? (document.getElementById("chemBoard") as HTMLCanvasElement | null);
    const w = cv ? cv.clientWidth : 800, h = cv ? cv.clientHeight : 600;
    return { x: w / 2 - uiState.panX, y: h / 2 - uiState.panY };
}
