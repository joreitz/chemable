// src/chemistry/coordination-tool.ts
// Platzieren von Koordinationsgeometrien als echte Atome/Bindungen (+ optionale Polyederkanten).
// Klick: Standardausrichtung, Ziehen: Drehung in der Ebene (15°-Raster, Strg = frei).
// Klick auf ein bestehendes Atom macht es zum Zentralatom.
import { state } from "../state";
import { px } from "../core/view";
import { uiState } from "../core/ui-state";
import { Atom, Graphic } from "../types";
import { findAtomNearPosition } from "../geometry";
import { geometryDef, geometrySettings, projectVerts, bondTypeForDepth, polyhedronEdges } from "./coordination";

type V2 = [number, number];
interface Layout { cx: number; cy: number; up: V2; L: number }
interface Computed { pts: { x: number; y: number; D: number; type: number }[]; edges: { i: number; j: number; hidden: boolean }[] }

interface Placed {
    geometry: string; centerId: number; ownCenter: boolean; ligandIds: number[]; edgeIds: number[];
    layout: Layout; positions: V2[];
}
let last: Placed | null = null;

let drag: { layout: Layout; anchorId: number | null } | null = null;
let hover: [number, number] | null = null;
export let geometryPreview: (Computed & { cx: number; cy: number }) | null = null;

function compute(l: Layout): Computed {
    const s = geometrySettings, def = geometryDef(s.geometry);
    const right: V2 = [-l.up[1], l.up[0]];
    const pts = projectVerts(def.verts, s.tilt, s.spin, s.spread).map(p => ({
        x: l.cx + l.L * (p.X * right[0] + p.U * l.up[0]),
        y: l.cy + l.L * (p.X * right[1] + p.U * l.up[1]),
        D: p.D, type: bondTypeForDepth(p.D),
    }));
    return { pts, edges: s.edges ? polyhedronEdges(def, s.tilt, s.spin) : [] };
}

function anchorAt(x: number, y: number): Atom | null {
    const a = findAtomNearPosition(x, y, state.getAtoms(), px(20));
    return a && a.element !== "TEXT" && a.element !== "DUMMY" ? a : null;
}

const label = (v: string, fb: string) => (v ?? "").trim() || fb;
// Koordinationsbindungen etwas länger als normale Bindungen, damit Labels nicht kollidieren
const bondLength = () => uiState.currentBondLength * Math.max(0.5, Math.min(4, geometrySettings.size || 1.5));

function makeEdge(i: number, j: number, hidden: boolean, ids: number[], c: Computed): Graphic {
    return {
        id: state.getNextId(), kind: hidden ? "line_dashed" : "line",
        x1: c.pts[i].x, y1: c.pts[i].y, x2: c.pts[j].x, y2: c.pts[j].y,
        color: "#777777", lineWidth: Math.max(0.8, uiState.globalLineWidth * 0.6), z: -1,
        atomRefs: [ids[i], ids[j]],
    };
}

function commit(l: Layout, anchorId: number | null) {
    const s = geometrySettings, c = compute(l);
    state.saveState();
    let center = anchorId !== null ? state.getAtoms().find(a => a.id === anchorId) : undefined;
    const ownCenter = !center;
    if (!center) {
        center = { id: state.getNextId(), element: label(s.center, "M"), x: l.cx, y: l.cy };
        state.addAtom(center);
    }
    const ligandIds = c.pts.map(p => {
        const a: Atom = { id: state.getNextId(), element: label(s.ligand, "L"), x: p.x, y: p.y, z: p.D * l.L * 0.2 };
        state.addAtom(a);
        state.addBond({ id1: center!.id, id2: a.id, type: p.type });
        return a.id;
    });
    const edgeIds = c.edges.map(e => { const g = makeEdge(e.i, e.j, e.hidden, ligandIds, c); state.addGraphic(g); return g.id; });
    last = { geometry: s.geometry, centerId: center.id, ownCenter, ligandIds, edgeIds, layout: l, positions: c.pts.map(p => [p.x, p.y] as V2) };
}

// Ist die zuletzt platzierte Geometrie noch unverändert (dann darf das Panel sie live anpassen)?
export function canRelayoutLast(): boolean {
    if (!last || last.geometry !== geometrySettings.geometry) return false;
    const atoms = state.getAtoms();
    const center = atoms.find(a => a.id === last!.centerId);
    if (!center || Math.hypot(center.x - last.layout.cx, center.y - last.layout.cy) > 0.5) return false;
    return last.ligandIds.every((id, k) => {
        const a = atoms.find(q => q.id === id);
        return !!a && Math.hypot(a.x - last!.positions[k][0], a.y - last!.positions[k][1]) < 0.5;
    });
}

export function relayoutLast(): boolean {
    if (!canRelayoutLast() || !last) return false;
    last.layout.L = bondLength();
    const s = geometrySettings, c = compute(last.layout), atoms = state.getAtoms(), bonds = state.getBonds();
    const center = atoms.find(a => a.id === last!.centerId)!;
    if (last.ownCenter) center.element = label(s.center, "M");      // fremdes Zentralatom nie umbenennen
    last.ligandIds.forEach((id, k) => {
        const a = atoms.find(q => q.id === id)!, p = c.pts[k];
        a.x = p.x; a.y = p.y; a.z = p.D * last!.layout.L * 0.2; a.element = label(s.ligand, "L");
        const b = bonds.find(q => (q.id1 === center.id && q.id2 === id) || (q.id2 === center.id && q.id1 === id));
        if (b) { b.id1 = center.id; b.id2 = id; b.type = p.type; }
    });
    state.removeGraphics(new Set(last.edgeIds));
    last.edgeIds = c.edges.map(e => { const g = makeEdge(e.i, e.j, e.hidden, last!.ligandIds, c); state.addGraphic(g); return g.id; });
    last.positions = c.pts.map(p => [p.x, p.y] as V2);
    return true;
}

function layoutAt(x: number, y: number): { layout: Layout; anchorId: number | null } {
    const a = anchorAt(x, y);
    return { layout: { cx: a ? a.x : x, cy: a ? a.y : y, up: [0, -1], L: bondLength() }, anchorId: a ? a.id : null };
}

export function geometryMouseDown(x: number, y: number, e: MouseEvent, render: () => void): boolean {
    if (uiState.editMode !== "geometry" || e.button !== 0) return false;
    drag = layoutAt(x, y);
    geometryPreview = { ...compute(drag.layout), cx: drag.layout.cx, cy: drag.layout.cy };
    render(); return true;
}

export function geometryMouseMove(x: number, y: number, e: MouseEvent, render: () => void): boolean {
    if (uiState.editMode !== "geometry") { geometryPreview = null; return false; }
    let l: Layout;
    if (drag) {
        l = drag.layout;
        const dx = x - l.cx, dy = y - l.cy, d = Math.hypot(dx, dy);
        if (d > 8) {
            let a = Math.atan2(dy, dx);
            if (!e.ctrlKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
            l.up = [Math.cos(a), Math.sin(a)];
        }
    } else { hover = [x, y]; l = layoutAt(x, y).layout; }   // Schwebende Vorschau am Mauszeiger
    geometryPreview = { ...compute(l), cx: l.cx, cy: l.cy };
    render(); return true;
}

export function geometryMouseUp(render: () => void): boolean {
    if (!drag) return false;
    commit(drag.layout, drag.anchorId);
    drag = null; geometryPreview = null;
    render(); return true;
}

// Nach Änderung der Einstellungen (z.B. Mausrad) die Vorschau am aktuellen Ort neu rechnen
export function refreshGeometryPreview() {
    if (uiState.editMode !== "geometry") return;
    const l = drag ? drag.layout : hover ? layoutAt(hover[0], hover[1]).layout : null;
    if (l) geometryPreview = { ...compute(l), cx: l.cx, cy: l.cy };
}

// Vorschau in Bildschirmkoordinaten (Pan wird hier berücksichtigt)
export function drawGeometryPreview(ctx: CanvasRenderingContext2D) {
    const p = geometryPreview;
    if (!p || uiState.editMode !== "geometry") return;
    ctx.save();
    ctx.translate(uiState.panX, uiState.panY);
    ctx.scale(uiState.zoom, uiState.zoom);
    ctx.globalAlpha = 0.55; ctx.strokeStyle = "#007bff"; ctx.fillStyle = "#007bff"; ctx.lineCap = "round";
    ctx.lineWidth = 1;
    p.edges.forEach(e => {
        ctx.setLineDash(e.hidden ? [4, 3] : []);
        ctx.beginPath(); ctx.moveTo(p.pts[e.i].x, p.pts[e.i].y); ctx.lineTo(p.pts[e.j].x, p.pts[e.j].y); ctx.stroke();
    });
    ctx.setLineDash([]);
    p.pts.forEach(q => {
        const dx = q.x - p.cx, dy = q.y - p.cy, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
        if (q.type === 5) {
            ctx.beginPath(); ctx.moveTo(p.cx, p.cy);
            ctx.lineTo(q.x + nx * 5, q.y + ny * 5); ctx.lineTo(q.x - nx * 5, q.y - ny * 5); ctx.closePath(); ctx.fill();
        } else if (q.type === 6) {
            ctx.lineWidth = 1.5; ctx.beginPath();
            for (let i = 0; i < 6; i++) {
                const f = i / 5, x = p.cx + dx * f, y = p.cy + dy * f, w = 1 + 4 * f;
                ctx.moveTo(x + nx * w, y + ny * w); ctx.lineTo(x - nx * w, y - ny * w);
            }
            ctx.stroke();
        } else {
            ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p.cx, p.cy); ctx.lineTo(q.x, q.y); ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fill();
    });
    ctx.beginPath(); ctx.arc(p.cx, p.cy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
}
