// src/chemistry/coordination.ts
// Koordinationsgeometrien: Ligandenrichtungen in 3D, Projektion mit Blickwinkel
// und leichter Schrägprojektion ("Depth spread"), damit vordere und hintere Liganden
// in der Zeichnung nicht übereinander fallen. Optisch überzeugend > exakte Winkel.

export type V3 = [number, number, number];

export interface GeometryDef {
    key: string;
    label: string;
    verts: V3[];         // Ligandenrichtungen (Einheitsvektoren, lokale z-Achse = "oben")
    tilt: number;        // empfohlene Ansicht
    spin: number;
    spread?: number;     // empfohlene Schrägprojektion (Standard 0.3)
    axis: string;        // Hauptsymmetrieachse (immer lokale z-Achse; "Spin" dreht darum)
    edges: boolean;      // Polyederkanten standardmäßig an?
}

const ring = (k: number, z = 0, phase = 0): V3[] => {
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return Array.from({ length: k }, (_, i) => {
        const a = phase + (2 * Math.PI * i) / k;
        return [r * Math.cos(a), r * Math.sin(a), z] as V3;
    });
};
const s3 = 1 / Math.sqrt(3);

export const GEOMETRIES: GeometryDef[] = [
    { key: "linear",   label: "Linear",                 verts: [[0, 0, 1], [0, 0, -1]],               tilt: 0,  spin: 0,   axis: "C∞", edges: false },
    { key: "trigonal", label: "Trigonal planar",        verts: ring(3, 0, Math.PI / 2),               tilt: 90, spin: 0,   axis: "C3", edges: false },
    { key: "tetra",    label: "Tetrahedral",            verts: [[0, 0, 1], ...ring(3, -1 / 3, 0)],    tilt: 0,  spin: 0,   spread: 0.5, axis: "C3", edges: false },
    { key: "sqplanar", label: "Square planar",          verts: ring(4),                               tilt: 25, spin: 25,  axis: "C4", edges: false },
    { key: "tbp",      label: "Trigonal bipyramidal",   verts: [[0, 0, 1], [0, 0, -1], ...ring(3)],   tilt: 12, spin: 15,  axis: "C3", edges: false },
    { key: "sqpy",     label: "Square pyramidal",       verts: [[0, 0, 1], ...ring(4)],               tilt: 15, spin: 25,  axis: "C4", edges: false },
    { key: "oct",      label: "Octahedral",             verts: [[0, 0, 1], [0, 0, -1], ...ring(4)],   tilt: 15, spin: 25,  axis: "C4", edges: false },
    { key: "tprism",   label: "Trigonal prismatic",     verts: [...ring(3, 0.6, 0), ...ring(3, -0.6, 0)], tilt: 15, spin: 15, axis: "C3", edges: true },
    { key: "pbp",      label: "Pentagonal bipyramidal", verts: [[0, 0, 1], [0, 0, -1], ...ring(5)],   tilt: 15, spin: 10,  axis: "C5", edges: false },
    { key: "cubic",    label: "Cubic (CN 8, bcc)",      verts: [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => [x * s3, y * s3, z * s3] as V3))),
                                                        tilt: 18, spin: 25,  axis: "C4", edges: true },
    { key: "sqap",     label: "Square antiprismatic",   verts: [...ring(4, 0.55, 0), ...ring(4, -0.55, Math.PI / 4)], tilt: 15, spin: 20, axis: "C4", edges: true },
];
// Alle Geometrien haben ihre Hauptachse entlang lokal z: "Spin" dreht also immer um Cn.
// Trigonal planar liegt daher in der xy-Ebene; Lehrbuchansicht = Draufsicht (Tilt 90°).

export const geometryDef = (key?: string) => GEOMETRIES.find(g => g.key === key) ?? GEOMETRIES[6];

// --- Einstellungen (persistiert) ---
export interface GeometrySettings {
    geometry: string; tilt: number; spin: number; spread: number; size: number;
    center: string; ligand: string; edges: boolean;
}
const KEY = "chemable-geometry";
export const geometrySettings: GeometrySettings = (() => {
    const d: GeometrySettings = { geometry: "oct", tilt: 15, spin: 25, spread: 0.3, size: 1.5, center: "M", ligand: "L", edges: false };
    try { return { ...d, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return d; }
})();
export function saveGeometrySettings() {
    try { localStorage.setItem(KEY, JSON.stringify(geometrySettings)); } catch { /* ignore */ }
}

// --- Projektion ---
// Vorne liegende Liganden rutschen leicht nach links unten, hintere nach rechts oben
const SHEAR: [number, number] = [-0.25, -0.97];
// Projektion verkürzt Bindungen, die auf den Betrachter zeigen; Lehrbuchzeichnungen tun das kaum.
// Alles unter dieser Länge wird auf sie gestreckt (Keil/Strich übernehmen den Tiefeneindruck).
const MIN_LEN = 0.75;
export const DEPTH_PLAIN = 0.35;     // |Tiefe| darunter: normale Bindung

export interface Projected { X: number; U: number; D: number }

export function projectVerts(verts: V3[], tilt: number, spin: number, spread: number): Projected[] {
    const e = tilt * Math.PI / 180, s = spin * Math.PI / 180;
    const ce = Math.cos(e), se = Math.sin(e), cs = Math.cos(s), ss = Math.sin(s);
    return verts.map(([x0, y0, z]) => {
        const x = x0 * cs - y0 * ss, y = x0 * ss + y0 * cs;
        const D = -y * ce + z * se;
        let X = x + spread * D * SHEAR[0], U = y * se + z * ce + spread * D * SHEAR[1];
        const l = Math.hypot(X, U);
        if (l > 0.05 && l < MIN_LEN) { X *= MIN_LEN / l; U *= MIN_LEN / l; }
        return { X, U, D };
    });
}

export const bondTypeForDepth = (D: number) => D > DEPTH_PLAIN ? 5 : D < -DEPTH_PLAIN ? 6 : 1;

// --- Polyederkanten über die konvexe Hülle (Brute Force, n ≤ 8) ---
interface HullEdge { i: number; j: number; normals: V3[] }
const edgeCache = new Map<string, HullEdge[]>();

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function hullEdges(def: GeometryDef): HullEdge[] {
    const hit = edgeCache.get(def.key); if (hit) return hit;
    const v = def.verts, n = v.length, eps = 1e-6;
    const edges = new Map<string, HullEdge>();
    const addEdge = (i: number, j: number, nrm: V3) => {
        const k = i < j ? `${i}-${j}` : `${j}-${i}`;
        const e = edges.get(k) ?? { i: Math.min(i, j), j: Math.max(i, j), normals: [] };
        e.normals.push(nrm); edges.set(k, e);
    };
    // Polygon (in einer Ebene) nach Winkel um den Schwerpunkt ordnen und umlaufend verbinden
    const polygon = (idx: number[], nrm: V3) => {
        const c: V3 = [0, 0, 0];
        idx.forEach(i => { c[0] += v[i][0] / idx.length; c[1] += v[i][1] / idx.length; c[2] += v[i][2] / idx.length; });
        let u = sub(v[idx[0]], c); const l = Math.hypot(...u) || 1; u = [u[0] / l, u[1] / l, u[2] / l];
        const w = cross(nrm, u);
        const sorted = idx.slice().sort((a, b) => {
            const pa = sub(v[a], c), pb = sub(v[b], c);
            return Math.atan2(dot(pa, w), dot(pa, u)) - Math.atan2(dot(pb, w), dot(pb, u));
        });
        sorted.forEach((i, k) => addEdge(i, sorted[(k + 1) % sorted.length], nrm));
    };

    const planes = new Set<string>();
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) {
        let nrm = cross(sub(v[b], v[a]), sub(v[c], v[a]));
        const l = Math.hypot(...nrm); if (l < eps) continue;
        nrm = [nrm[0] / l, nrm[1] / l, nrm[2] / l];
        let off = dot(nrm, v[a]);
        const sides = v.map(p => dot(nrm, p) - off);
        if (sides.every(s => s <= eps)) { /* nach außen */ }
        else if (sides.every(s => s >= -eps)) { nrm = [-nrm[0], -nrm[1], -nrm[2]]; off = -off; }
        else continue;
        const key = [...nrm, off].map(x => Math.round(x * 1e4)).join(",");
        if (planes.has(key)) continue;
        planes.add(key);
        const onPlane = v.map((p, i) => i).filter(i => Math.abs(dot(nrm, v[i]) - off) < 1e-4);
        if (onPlane.length === n) continue;          // komplett planar -> unten
        polygon(onPlane, nrm);
    }
    let out = [...edges.values()];
    if (!out.length && n >= 3) {
        // Planare Geometrie: einfacher Umriss, Normale egal (immer sichtbar)
        const e1 = sub(v[1], v[0]); let nrm: V3 = [0, 0, 1];
        for (let k = 2; k < n; k++) { const c = cross(e1, sub(v[k], v[0])); if (Math.hypot(...c) > eps) { nrm = c; break; } }
        const l = Math.hypot(...nrm); nrm = [nrm[0] / l, nrm[1] / l, nrm[2] / l];
        polygon(v.map((_, i) => i), nrm);
        out = [...edges.values()].map(e => ({ ...e, normals: [] }));
    }
    edgeCache.set(def.key, out);
    return out;
}

// Kanten mit Sichtbarkeit in der aktuellen Ansicht
export function polyhedronEdges(def: GeometryDef, tilt: number, spin: number): { i: number; j: number; hidden: boolean }[] {
    const e = tilt * Math.PI / 180, s = spin * Math.PI / 180;
    const ce = Math.cos(e), se = Math.sin(e), cs = Math.cos(s), ss = Math.sin(s);
    const depthOf = ([x0, y0, z]: V3) => { const y = x0 * ss + y0 * cs; return -y * ce + z * se; };
    return hullEdges(def).map(ed => ({
        i: ed.i, j: ed.j,
        // Kante sichtbar, wenn eine angrenzende Fläche zum Betrachter zeigt
        hidden: ed.normals.length > 0 && ed.normals.every(nm => depthOf(nm) < -1e-3),
    }));
}
