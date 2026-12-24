import { state } from "../state";
import { uiState } from "../core/ui-state";
import { px } from "../core/view";
import { Graphic } from "../types";
import { SHAPES, buildPrims, zOf } from "./shapes";
import { findAtomNearPosition } from "../geometry";
import { liveGraphics } from "../draw";
import { flatten, distToPolylines, handlePoints, insidePolylines } from "./primitives";

export let activeShape: string | null = null;
export let previewGraphic: Graphic | null = null;
export function setActiveShape(kind: string | null) { activeShape = kind; }

// Benachrichtigt Panels (z.B. Orbital-Menü), wenn sich die Grafik-Auswahl ändert
let selectListener: ((g: Graphic | null) => void) | null = null;
export function setGraphicSelectListener(fn: (g: Graphic | null) => void) { selectListener = fn; }

type Drag = { mode: "create" | "move" | "p1" | "p2" | "bow"; g: Graphic; ox: number; oy: number; base: Graphic };
let drag: Drag | null = null;

function hitDist(g: Graphic, x: number, y: number) {
    let prims = buildPrims(g);
    // Bei Flächenformen nur die sichtbare Kontur, nicht innere Glanzlichter/Schattierungen
    if (SHAPES[g.kind]?.hitFilled) prims = prims.filter(p => p.stroke !== false);
    return distToPolylines(flatten(prims), x, y);
}

export function graphicAt(x: number, y: number, tol = 7, opts: { anchored?: boolean; outlineOnly?: boolean } = {}): Graphic | null {
    const gs = liveGraphics(state.getGraphics(), state.getAtoms(), uiState.currentFontSize * 0.55);
    for (let i = gs.length - 1; i >= 0; i--) {
        // An Atome gekoppelte Grafiken (Polyederkanten) folgen den Atomen und sind nicht einzeln greifbar –
        // sonst fängt jede Kante Klicks ab, die eigentlich ein Lasso starten sollen
        if (gs[i].atomRefs && !opts.anchored) continue;
        // Fläche zählt nur im Vordergrund; hinter dem Molekül trifft nur die Kontur (sonst kein Lasso darüber möglich)
        if (!opts.outlineOnly && SHAPES[gs[i].kind]?.hitFilled && zOf(gs[i]) >= 0 && insidePolylines(flatten(buildPrims(gs[i])), x, y)) return gs[i];
        if (hitDist(gs[i], x, y) <= px(tol) + (gs[i].lineWidth ?? uiState.globalLineWidth)) return gs[i];
    }
    return null;
}
function handleAt(g: Graphic, x: number, y: number) {
    return handlePoints(g).find(h => Math.hypot(h.x - x, h.y - y) <= px(8)) ?? null;
}

// Orbitale (zentrierte Formen) rasten mit ihrem Mittelpunkt an einem nahen Atom ein
const SNAP = 16;
function snapCenter(g: Graphic) {
    if (g.kind !== "orbital") return;
    const a = state.getAtoms().filter(q => q.element !== "TEXT" && q.element !== "DUMMY")
        .map(q => ({ q, d: Math.hypot(q.x - g.x1, q.y - g.y1) })).sort((p, r) => p.d - r.d)[0];
    if (a && a.d <= SNAP) {
        const dx = a.q.x - g.x1, dy = a.q.y - g.y1;
        g.x1 += dx; g.y1 += dy; g.x2 += dx; g.y2 += dy; g.anchor = a.q.id;
    } else delete g.anchor;
}

function makeGraphic(kind: string, x: number, y: number): Graphic {
    const def = SHAPES[kind];
    return { id: state.getNextId(), kind, x1: x, y1: y, x2: x, y2: y,
             color: uiState.globalColor, lineWidth: uiState.globalLineWidth, ...(def.defaults ?? {}), ...(def.init?.() ?? {}) };
}

export function graphicsMouseDown(x: number, y: number, e: MouseEvent, render: () => void): boolean {
    if (e.button !== 0) return false;

    if (uiState.editMode === "shape" && activeShape) {
        const def = SHAPES[activeShape];
        if (def.fixed) {
            state.saveState();
            state.addGraphic(makeGraphic(activeShape, x, y));
            render(); return true;
        }
        previewGraphic = makeGraphic(activeShape, x, y);
        snapCenter(previewGraphic);
        drag = { mode: "create", g: previewGraphic, ox: previewGraphic.x1, oy: previewGraphic.y1, base: { ...previewGraphic } };
        return true;
    }

    if (uiState.editMode !== "select" && uiState.editMode !== "move") return false;

    // Erst Handles bereits selektierter Grafiken, dann Körper
    for (const id of state.getSelectedGraphicIds()) {
        const g = state.getGraphics().find(q => q.id === id);
        if (!g) continue;
        const h = handleAt(g, x, y);
        if (h) { state.saveState(); drag = { mode: h.role, g, ox: x, oy: y, base: { ...g } }; return true; }
    }
    let hit = graphicAt(x, y);
    // Atome haben Vorrang vor Grafiken, die hinter dem Molekül liegen
    if (hit && zOf(hit) < 0 && findAtomNearPosition(x, y, state.getAtoms(), px(20))) hit = null;
    // Auswahlwerkzeug: Strg+Klick ergänzt die Auswahl, Ziehen an einem Teil einer gemischten Auswahl
    // verschiebt alles – beides erledigt die Auswahl-Logik in mouse-interactions
    if (uiState.editMode === "select") {
        if (e.ctrlKey || e.metaKey || !hit) return false;
        if (state.getSelectedGraphicIds().has(hit.id) && (state.getSelectedAtomIds().size || state.getSelectedGraphicIds().size > 1)) return false;
    }
    if (!hit) {
        if (state.getSelectedGraphicIds().size) { state.clearGraphicSelection(); selectListener?.(null); }
        return false;
    }
    // Vor dem Krümmungs-Feature gespeicherte Linien/Pfeile bekommen ihren Griff nachträglich
    if (SHAPES[hit.kind]?.curvable && hit.bow === undefined && !hit.atomRefs) hit.bow = 0;
    state.selectGraphics([hit.id]);
    selectListener?.(hit);
    state.clearSelection();
    state.saveState();
    drag = { mode: "move", g: hit, ox: x, oy: y, base: { ...hit } };
    render(); return true;
}

export function graphicsMouseMove(x: number, y: number, e: MouseEvent, render: () => void): boolean {
    if (!drag) return false;
    const dx = x - drag.ox, dy = y - drag.oy;
    const g = drag.g, b = drag.base;

    if (drag.mode === "create" || drag.mode === "p2") {
        g.x2 = x; g.y2 = y;
        if (e.shiftKey) {                                     // 15°-Raster
            const a = Math.round(Math.atan2(y - g.y1, x - g.x1) / (Math.PI / 12)) * (Math.PI / 12);
            const l = Math.hypot(x - g.x1, y - g.y1);
            g.x2 = g.x1 + Math.cos(a) * l; g.y2 = g.y1 + Math.sin(a) * l;
        }
    } else if (drag.mode === "p1") {
        if (SHAPES[g.kind]?.centered) { g.x1 = b.x1 + dx; g.y1 = b.y1 + dy; g.x2 = b.x2 + dx; g.y2 = b.y2 + dy; snapCenter(g); }
        else { g.x1 = x; g.y1 = y; }
    }
    else if (drag.mode === "move") { g.x1 = b.x1 + dx; g.y1 = b.y1 + dy; g.x2 = b.x2 + dx; g.y2 = b.y2 + dy; snapCenter(g); }
    else if (drag.mode === "bow") {
        const vx = g.x2 - g.x1, vy = g.y2 - g.y1, l = Math.hypot(vx, vy) || 1;
        const mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2;
        g.bow = (-(x - mx) * (vy / l) + (y - my) * (vx / l)) / (l * 0.5);
        if (SHAPES[g.kind]?.curvable && Math.abs(g.bow) < 0.04) g.bow = 0;
    }
    render(); return true;
}

export function graphicsMouseUp(_x: number, _y: number, _e: MouseEvent, render: () => void): boolean {
    if (!drag) return false;
    if (drag.mode === "create") {
        const g = drag.g;
        const def = SHAPES[g.kind];
        if (Math.hypot(g.x2 - g.x1, g.y2 - g.y1) <= 8 && def?.defaultLen) { g.x2 = g.x1; g.y2 = g.y1 - def.defaultLen; }
        if (Math.hypot(g.x2 - g.x1, g.y2 - g.y1) > 8) { state.saveState(); state.addGraphic(g); }
        previewGraphic = null;
    }
    drag = null; render(); return true;
}

export function deleteSelectedGraphics(render: () => void): boolean {
    const sel = state.getSelectedGraphicIds();
    if (!sel.size) return false;
    state.saveState();
    state.removeGraphics(sel);
    state.clearGraphicSelection();
    render(); return true;
}

// Radierer: trifft auch Polyederkanten, bei Flächenformen aber nur die Kontur (kein versehentliches Löschen)
export function eraseGraphicAt(x: number, y: number): boolean {
    const g = graphicAt(x, y, 5, { anchored: true, outlineOnly: true });
    if (!g) return false;
    state.saveState();
    state.removeGraphics(new Set([g.id]));
    state.clearGraphicSelection();
    return true;
}
