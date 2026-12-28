// src/ui/zoom-badge.ts
// Zoom-Anzeige unten rechts: Klick = 100 %, Doppelklick = ganze Zeichnung einpassen
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { onViewChange, resetZoom, fitBounds, freeArea } from "../core/view";

export function fitDrawing() {
    const atoms = state.getAtoms(), gs = state.getGraphics();
    const xs = atoms.map(a => a.x).concat(gs.flatMap(g => [g.x1, g.x2]));
    const ys = atoms.map(a => a.y).concat(gs.flatMap(g => [g.y1, g.y2]));
    if (!xs.length) { resetZoom(); return; }
    fitBounds(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
}

export function initZoomBadge(render: () => void) {
    const el = document.getElementById("zoom-badge");
    if (!el) return;
    const paint = () => { el.textContent = `${Math.round(uiState.zoom * 100)} %`; };
    onViewChange(paint);
    paint();
    // unten rechts im freien Teil (nicht unter der Seitenleiste)
    const place = () => requestAnimationFrame(() => {
        const a = freeArea();
        el.style.right = `${Math.max(12, innerWidth - a.right + 12)}px`;
        el.style.bottom = `${Math.max(12, innerHeight - a.bottom + 12)}px`;
    });
    addEventListener("resize", place);
    place();
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Einfacher Klick erst nach kurzer Pause, damit ein Doppelklick nicht vorher auf 100 % springt
    el.addEventListener("click", () => {
        if (timer) return;
        timer = setTimeout(() => { timer = null; resetZoom(); render(); }, 220);
    });
    el.addEventListener("dblclick", () => {
        if (timer) { clearTimeout(timer); timer = null; }
        fitDrawing(); render();
    });
}
