// src/core/bond-crossings.ts
// Kreuzende Bindungen (Käfige wie Adamantan, Cuban, überbrückte Ringe): die vordere Bindung
// unterbricht die hintere mit einer kleinen Lücke, wie in ChemDraw.
// Vorn ist die Bindung mit größerer Tiefe z (3D-Ansicht), sonst die später gezeichnete.
import { Atom, Bond } from "../types";
import { wedgeHalfWidth } from "./stereo-geometry";

// Streifen um die vordere Bindung: Linie durch (px, py) mit Normale (nx, ny), halbe Breite h
export interface Band { px: number; py: number; nx: number; ny: number; h: number }

interface Seg { b: Bond; x1: number; y1: number; x2: number; y2: number; z: number; minX: number; maxX: number; minY: number; maxY: number }

const CUTTABLE = new Set([1, 2, 3, 6, 7]);      // Keile bleiben ganz, Pfeile (4) machen nicht mit

export function crossingBands(bonds: Bond[], atoms: Atom[], o: { lineWidth: number; spacing: number; offX?: number; offY?: number }): Map<Bond, Band[]> {
    const out = new Map<Bond, Band[]>();
    if (bonds.length < 2) return out;
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    const ox = o.offX ?? 0, oy = o.offY ?? 0;
    const segs: Seg[] = [];
    for (const b of bonds) {
        if (b.type === 4 || b.bow) continue;
        const a1 = byId.get(b.id1), a2 = byId.get(b.id2);
        if (!a1 || !a2 || a1.element === "TEXT" || a2.element === "TEXT") continue;
        const x1 = a1.x + ox, y1 = a1.y + oy, x2 = a2.x + ox, y2 = a2.y + oy;
        segs.push({ b, x1, y1, x2, y2, z: ((a1.z || 0) + (a2.z || 0)) / 2,
                    minX: Math.min(x1, x2), maxX: Math.max(x1, x2), minY: Math.min(y1, y2), maxY: Math.max(y1, y2) });
    }
    const margin = o.lineWidth + 2.5;
    for (let i = 0; i < segs.length; i++) {
        const A = segs[i];
        for (let j = i + 1; j < segs.length; j++) {
            const B = segs[j];
            if (B.minX > A.maxX || B.maxX < A.minX || B.minY > A.maxY || B.maxY < A.minY) continue;
            const ab = A.b, bb = B.b;
            if (ab.id1 === bb.id1 || ab.id1 === bb.id2 || ab.id2 === bb.id1 || ab.id2 === bb.id2) continue;
            const dx1 = A.x2 - A.x1, dy1 = A.y2 - A.y1, dx2 = B.x2 - B.x1, dy2 = B.y2 - B.y1;
            const den = dx1 * dy2 - dy1 * dx2;
            const l1 = Math.hypot(dx1, dy1), l2 = Math.hypot(dx2, dy2);
            if (!l1 || !l2 || Math.abs(den) < 0.25 * l1 * l2) continue;          // fast parallel: keine Lücke
            const wx = B.x1 - A.x1, wy = B.y1 - A.y1;
            const t = (wx * dy2 - wy * dx2) / den, u = (wx * dy1 - wy * dx1) / den;
            if (t < 0.08 || t > 0.92 || u < 0.08 || u > 0.92) continue;
            // Vorn: größere Tiefe, bei gleicher Tiefe die spätere Bindung
            const bFront = Math.abs(A.z - B.z) > 1e-6 ? B.z > A.z : true;
            const front = bFront ? B : A, back = bFront ? A : B, uf = bFront ? u : t;
            if (!CUTTABLE.has(back.b.type)) continue;
            const fl = bFront ? l2 : l1;
            const fx = (front.x2 - front.x1) / fl, fy = (front.y2 - front.y1) / fl;
            const band: Band = { px: front.x1, py: front.y1, nx: -fy, ny: fx, h: halfWidth(front.b, uf, o, wedgeHalfWidth(fl, o.lineWidth, front.z)) + margin };
            const list = out.get(back.b);
            if (list) list.push(band); else out.set(back.b, [band]);
        }
    }
    return out;
}

// Halbe Breite der vorderen Bindung an der Kreuzungsstelle (u = 0 … 1 entlang der Bindung)
function halfWidth(b: Bond, u: number, o: { lineWidth: number; spacing: number }, w: number): number {
    const lw = o.lineWidth / 2, sp = b.spacing || o.spacing;
    if (b.type === 2) return sp + lw;
    if (b.type === 3) return Math.max(sp, 4) + lw;
    if (b.type === 5 || b.type === 6) return Math.min(1, w * 0.3) + (w - Math.min(1, w * 0.3)) * u + lw;
    return lw;
}

// Sichtbare Stücke (Parameter 0 … 1) einer Linie, die durch die Streifen läuft
export function visiblePieces(x1: number, y1: number, x2: number, y2: number, bands: Band[]): [number, number][] {
    const hidden: [number, number][] = [];
    for (const s of bands) {
        const d0 = (x1 - s.px) * s.nx + (y1 - s.py) * s.ny;
        const d1 = (x2 - s.px) * s.nx + (y2 - s.py) * s.ny;
        if (Math.abs(d1 - d0) < 1e-9) continue;
        let ta = (-s.h - d0) / (d1 - d0), tb = (s.h - d0) / (d1 - d0);
        if (ta > tb) [ta, tb] = [tb, ta];
        if (tb <= 0 || ta >= 1) continue;
        hidden.push([Math.max(0, ta), Math.min(1, tb)]);
    }
    if (!hidden.length) return [[0, 1]];
    hidden.sort((p, q) => p[0] - q[0]);
    const out: [number, number][] = [];
    let t0 = 0;
    for (const [a, b] of hidden) {
        if (a > t0 + 1e-6) out.push([t0, a]);
        t0 = Math.max(t0, b);
    }
    if (t0 < 1 - 1e-6) out.push([t0, 1]);
    return out;
}

export function insideBands(x: number, y: number, bands: Band[]): boolean {
    return bands.some(s => Math.abs((x - s.px) * s.nx + (y - s.py) * s.ny) < s.h);
}
