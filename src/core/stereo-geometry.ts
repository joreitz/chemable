// src/core/stereo-geometry.ts
// Keil- und Strichkeil-Geometrie, abhängig von Bindungslänge und Linienbreite, damit kurze Bindungen
// (z. B. aus ChemDraw-Dateien) und dicke Linien unterscheidbar bleiben. Genutzt von Zeichenfläche,
// SVG-/Office-Export und den Kreuzungslücken.

// Halbe Breite am breiten Ende eines Keils. len = volle Bindungslänge (Atom zu Atom), z = Tiefe.
export function wedgeHalfWidth(len: number, lineWidth: number, z = 0): number {
    const base = Math.min(5, Math.max(lineWidth * 1.25, len * 0.085));
    return Math.min(base * 1.6, Math.max(base * 0.6, base + z * 0.05));
}

// Querstriche eines Strichkeils: Lage entlang der gezeichneten Strecke (0..1) und halbe Breite.
// Fester Abstand statt fester Anzahl: Zwischen zwei Strichen bleibt immer eine sichtbare Lücke.
export function hashMarks(len: number, drawnLen: number, lineWidth: number, z = 0): { t: number; half: number }[] {
    const W = wedgeHalfWidth(len, lineWidth, z);
    const step = Math.max(3, lineWidth * 2.4 + 2.2);
    const n = Math.max(3, Math.min(14, Math.floor(drawnLen / step) + 1));
    const w0 = Math.min(1, W * 0.3);
    const out: { t: number; half: number }[] = [];
    for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        out.push({ t, half: w0 + (W - w0) * t });
    }
    return out;
}
