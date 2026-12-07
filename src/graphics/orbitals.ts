// src/graphics/orbitals.ts
// Orbital-Zeichnungen: Lappen/Ringe werden aus den reellen Kugelflächenfunktionen abgeleitet
// (Polarplot r = |Y|^EXP), im Raum gedreht, orthographisch projiziert und als konvexe
// Hülle mit glatter Bézier-Kontur ausgegeben. Die Stile erzeugen daraus normale Prims,
// damit Canvas, SVG/PDF-Export und Hit-Test ohne Sonderwege funktionieren.
import { Graphic } from "../types";
import { Prim, Seg, M, L, Q, Z } from "./primitives";

type V2 = [number, number];
type V3 = [number, number, number];

export interface OrbitalPreset {
    key: string;
    label: string;      // Klartext (Tooltip)
    html: string;       // Beschriftung mit Sub-/Superskript
    group: "s" | "p" | "d" | "f" | "hybrid";
    f: (x: number, y: number, z: number) => number;
}

const S3 = Math.sqrt(3);
export const ORBITALS: OrbitalPreset[] = [
    { key: "s",      group: "s", label: "s",              html: "s",                    f: () => 1 },
    { key: "px",     group: "p", label: "p_x",            html: "p<sub>x</sub>",        f: x => x },
    { key: "py",     group: "p", label: "p_y",            html: "p<sub>y</sub>",        f: (x, y) => y },
    { key: "pz",     group: "p", label: "p_z",            html: "p<sub>z</sub>",        f: (x, y, z) => z },
    { key: "dz2",    group: "d", label: "d_z²",           html: "d<sub>z²</sub>",       f: (x, y, z) => 3 * z * z - 1 },
    { key: "dxz",    group: "d", label: "d_xz",           html: "d<sub>xz</sub>",       f: (x, y, z) => x * z },
    { key: "dyz",    group: "d", label: "d_yz",           html: "d<sub>yz</sub>",       f: (x, y, z) => y * z },
    { key: "dxy",    group: "d", label: "d_xy",           html: "d<sub>xy</sub>",       f: (x, y) => x * y },
    { key: "dx2y2",  group: "d", label: "d_x²−y²",        html: "d<sub>x²−y²</sub>",    f: (x, y) => x * x - y * y },
    { key: "fz3",    group: "f", label: "f_z³",           html: "f<sub>z³</sub>",       f: (x, y, z) => z * (5 * z * z - 3) },
    { key: "fxz2",   group: "f", label: "f_xz²",          html: "f<sub>xz²</sub>",      f: (x, y, z) => x * (5 * z * z - 1) },
    { key: "fyz2",   group: "f", label: "f_yz²",          html: "f<sub>yz²</sub>",      f: (x, y, z) => y * (5 * z * z - 1) },
    { key: "fxyz",   group: "f", label: "f_xyz",          html: "f<sub>xyz</sub>",      f: (x, y, z) => x * y * z },
    { key: "fzx2y2", group: "f", label: "f_z(x²−y²)",     html: "f<sub>z(x²−y²)</sub>", f: (x, y, z) => z * (x * x - y * y) },
    { key: "fx3",    group: "f", label: "f_x(x²−3y²)",    html: "f<sub>x(x²−3y²)</sub>", f: (x, y) => x * (x * x - 3 * y * y) },
    { key: "fy3",    group: "f", label: "f_y(3x²−y²)",    html: "f<sub>y(3x²−y²)</sub>", f: (x, y) => y * (3 * x * x - y * y) },
    // Hybride entlang +z (normierte Linearkombination aus Y00 und Y10)
    { key: "sp",     group: "hybrid", label: "sp",        html: "sp",                   f: (x, y, z) => 1 + S3 * z },
    { key: "sp2",    group: "hybrid", label: "sp²",       html: "sp²",                  f: (x, y, z) => 1 / S3 + Math.SQRT2 * z },
    { key: "sp3",    group: "hybrid", label: "sp³",       html: "sp³",                  f: (x, y, z) => 0.5 + 1.5 * z },
];

export const ORBITAL_GROUPS: { id: OrbitalPreset["group"]; title: string }[] = [
    { id: "s", title: "s · l = 0" }, { id: "p", title: "p · l = 1" }, { id: "d", title: "d · l = 2" },
    { id: "f", title: "f · l = 3" }, { id: "hybrid", title: "Hybrids" },
];

export const orbitalPreset = (key?: string) => ORBITALS.find(o => o.key === key) ?? ORBITALS[3];

// --- Einstellungen für neue Orbitale (persistiert) ---
export type OrbitalStyle = "glass" | "comic" | "flat";
export interface OrbitalSettings {
    orbital: string; orbStyle: OrbitalStyle; tilt: number; spin: number; lobeWidth: number;
    colorPos: string; colorNeg: string; phaseFill: "both" | "pos" | "none"; dashed: boolean; opacity: number;
}
export const ORBITAL_DEFAULTS: OrbitalSettings = {
    orbital: "pz", orbStyle: "glass", tilt: 15, spin: 0, lobeWidth: 0.75,
    colorPos: "#3d6be0", colorNeg: "#f0912b", phaseFill: "both", dashed: false, opacity: 1,
};
const SETTINGS_KEY = "chemable-orbital";
export const orbitalSettings: OrbitalSettings = (() => {
    try { return { ...ORBITAL_DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") }; }
    catch { return { ...ORBITAL_DEFAULTS }; }
})();
export function saveOrbitalSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(orbitalSettings)); } catch { /* ignore */ }
}

// =====================================================================
// 1) Zerlegung in Lappen und Ringe (einmal pro Orbital, gecacht)
// =====================================================================
const NT = 64, NP = 128;        // Gitter auf der Kugel
const EXP = 1.5;                // Polarplot |Y|^EXP: etwas schlanker als |Y|, Ring/Lappen-Verhältnis bleibt sichtbar
const THR = 0.04;               // Knotenbereiche abtrennen

type CompKind = "sphere" | "lobe" | "ring";
interface Comp { sign: 1 | -1; kind: CompKind; pts: V3[]; dir: V3; axis: V3; h: number }

const rawCache = new Map<string, Comp[]>();
const compCache = new Map<string, Comp[]>();

const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function norm3(v: V3): V3 { const l = Math.hypot(v[0], v[1], v[2]); return l < 1e-9 ? [0, 0, 1] : [v[0] / l, v[1] / l, v[2] / l]; }

function cellOf(u: V3): number {
    const th = Math.acos(Math.max(-1, Math.min(1, u[2])));
    let ph = Math.atan2(u[1], u[0]); if (ph < 0) ph += 2 * Math.PI;
    const i = Math.min(NT - 1, Math.floor(th / Math.PI * NT));
    const j = Math.floor(ph / (2 * Math.PI) * NP) % NP;
    return i * NP + j;
}

function extract(p: OrbitalPreset): Comp[] {
    const hit = rawCache.get(p.key); if (hit) return hit;
    const n = NT * NP, vals = new Float64Array(n), dirs: V3[] = new Array(n);
    let max = 0;
    for (let i = 0; i < NT; i++) {
        const th = (i + 0.5) / NT * Math.PI, st = Math.sin(th), ct = Math.cos(th);
        for (let j = 0; j < NP; j++) {
            const ph = (j + 0.5) / NP * 2 * Math.PI;
            const u: V3 = [st * Math.cos(ph), st * Math.sin(ph), ct];
            const v = p.f(u[0], u[1], u[2]);
            dirs[i * NP + j] = u; vals[i * NP + j] = v;
            max = Math.max(max, Math.abs(v));
        }
    }
    const thr = THR * max;
    const label = new Int32Array(n).fill(-1);
    const groups: number[][] = [];
    for (let s = 0; s < n; s++) {
        if (label[s] >= 0 || Math.abs(vals[s]) <= thr) continue;
        const id = groups.length, sg = Math.sign(vals[s]), cells = [s], stack = [s];
        label[s] = id;
        while (stack.length) {
            const c = stack.pop()!, i = Math.floor(c / NP), j = c % NP;
            const nb = [i > 0 ? c - NP : -1, i < NT - 1 ? c + NP : -1, i * NP + (j + 1) % NP, i * NP + (j + NP - 1) % NP];
            for (const q of nb) {
                if (q < 0 || label[q] >= 0 || Math.abs(vals[q]) <= thr || Math.sign(vals[q]) !== sg) continue;
                label[q] = id; cells.push(q); stack.push(q);
            }
        }
        groups.push(cells);
    }

    const axes: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const comps: Comp[] = groups.map((cells, id) => {
        const sign = (vals[cells[0]] > 0 ? 1 : -1) as 1 | -1;
        const pts: V3[] = cells.map(c => {
            const r = Math.pow(Math.abs(vals[c]) / max, EXP), u = dirs[c];
            return [u[0] * r, u[1] * r, u[2] * r];
        });
        const sum: V3 = [0, 0, 0];
        pts.forEach(q => { sum[0] += q[0]; sum[1] += q[1]; sum[2] += q[2]; });
        const has = (u: V3) => label[cellOf(u)] === id;
        const containsAll = axes.every(a => has(a) && has([-a[0], -a[1], -a[2]]));
        let kind: CompKind = containsAll ? "sphere" : "lobe", axis: V3 = [0, 0, 1];
        if (!containsAll) for (let ax = 0; ax < 3; ax++) {
            const a = axes[ax];
            if (has(a) || has([-a[0], -a[1], -a[2]])) continue;
            // Umläuft die Komponente die Achse vollständig? -> Ring (Torus / Kegelring)
            const bins = new Array(36).fill(false);
            for (const c of cells) {
                const u = dirs[c], s1 = u[(ax + 1) % 3], s2 = u[(ax + 2) % 3];
                if (Math.hypot(s1, s2) < 1e-6) continue;
                bins[Math.floor((Math.atan2(s2, s1) + Math.PI) / (2 * Math.PI) * 36) % 36] = true;
            }
            if (bins.every(Boolean)) { kind = "ring"; axis = a; break; }
        }
        const h = kind === "ring" ? pts.reduce((acc, q) => acc + dot3(q, axis), 0) / pts.length : 0;
        return { sign, kind, pts, dir: norm3(sum), axis, h };
    });
    rawCache.set(p.key, comps);
    return comps;
}

// Breitenfaktor anwenden: Lappen quer zur Lappenachse, Ringe entlang der Ringachse stauchen
function components(p: OrbitalPreset, width: number): Comp[] {
    const key = `${p.key}|${width}`;
    const hit = compCache.get(key); if (hit) return hit;
    const out = extract(p).map(c => {
        let pts: V3[];
        if (c.kind === "sphere") pts = c.pts.slice();
        else if (c.kind === "lobe") {
            const d = c.dir;
            pts = c.pts.map(q => {
                const t = dot3(q, d);
                return [d[0] * t + (q[0] - d[0] * t) * width, d[1] * t + (q[1] - d[1] * t) * width,
                        d[2] * t + (q[2] - d[2] * t) * width] as V3;
            });
        } else {
            const a = c.axis;
            pts = c.pts.map(q => {
                const t = dot3(q, a), dt = (c.h + (t - c.h) * width) - t;
                return [q[0] + a[0] * dt, q[1] + a[1] * dt, q[2] + a[2] * dt] as V3;
            });
        }
        if (c.kind !== "sphere") pts.push([0, 0, 0]);       // jeder Lappen beginnt am Kern
        return { ...c, pts };
    });
    compCache.set(key, out);
    return out;
}

// =====================================================================
// 2) Projektion und 2D-Kontur
// =====================================================================
interface View { cx: number; cy: number; L: number; up: V2; right: V2; ce: number; se: number; cs: number; ss: number }

function makeView(g: Graphic): View {
    const dx = g.x2 - g.x1, dy = g.y2 - g.y1, L = Math.hypot(dx, dy) || 1;
    const up: V2 = [dx / L, dy / L], right: V2 = [-up[1], up[0]];
    const e = (g.tilt ?? ORBITAL_DEFAULTS.tilt) * Math.PI / 180, s = (g.spin ?? ORBITAL_DEFAULTS.spin) * Math.PI / 180;
    return { cx: g.x1, cy: g.y1, L, up, right, ce: Math.cos(e), se: Math.sin(e), cs: Math.cos(s), ss: Math.sin(s) };
}

// lokal (x,y,z) -> Blickkoordinaten (X rechts, U oben, D zum Betrachter)
function toView(v: View, p: V3): V3 {
    const x = p[0] * v.cs - p[1] * v.ss, y = p[0] * v.ss + p[1] * v.cs, z = p[2];
    return [x, y * v.se + z * v.ce, -y * v.ce + z * v.se];
}
function toScreen(v: View, q: V3): V2 {
    return [v.cx + v.L * (q[0] * v.right[0] + q[1] * v.up[0]), v.cy + v.L * (q[0] * v.right[1] + q[1] * v.up[1])];
}

function hull(pts: V2[]): V2[] {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o: V2, a: V2, b: V2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo: V2[] = [], up: V2[] = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) {
        const q = p[i];
        while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q);
    }
    up.pop(); lo.pop();
    return lo.concat(up);
}

// Zu dicht liegende Hüllpunkte ausdünnen (glattere Kurve, kleinere SVGs)
function decimate(v: V2[], minD: number): V2[] {
    if (v.length < 8) return v;
    const out: V2[] = [v[0]];
    for (let i = 1; i < v.length; i++) {
        const l = out[out.length - 1];
        if (Math.hypot(v[i][0] - l[0], v[i][1] - l[1]) >= minD) out.push(v[i]);
    }
    return out.length >= 6 ? out : v;
}

// Geschlossener quadratischer B-Spline durch die Hüllpunkte als Kontrollpunkte
function smoothClosed(v: V2[]): Seg[] {
    const n = v.length;
    if (n < 3) return n ? [M(v[0][0], v[0][1]), Z()] : [];
    const mid = (a: V2, b: V2): V2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const s = mid(v[n - 1], v[0]), d: Seg[] = [M(s[0], s[1])];
    for (let i = 0; i < n; i++) { const m = mid(v[i], v[(i + 1) % n]); d.push(Q(v[i][0], v[i][1], m[0], m[1])); }
    d.push(Z());
    return d;
}

// Gedrehte Ellipse aus 8 Quadratsegmenten (affines Bild eines Kreises)
function ellipsePath(c: V2, a: V2, b: V2, ra: number, rb: number): Seg[] {
    const at = (t: number, k = 1): V2 => [c[0] + (a[0] * ra * Math.cos(t) + b[0] * rb * Math.sin(t)) * k,
                                         c[1] + (a[1] * ra * Math.cos(t) + b[1] * rb * Math.sin(t)) * k];
    const k = 1 / Math.cos(Math.PI / 8), p0 = at(0), d: Seg[] = [M(p0[0], p0[1])];
    for (let i = 0; i < 8; i++) {
        const t0 = i * Math.PI / 4, cp = at(t0 + Math.PI / 8, k), e = at(t0 + Math.PI / 4);
        d.push(Q(cp[0], cp[1], e[0], e[1]));
    }
    d.push(Z());
    return d;
}

const shift = (d: Seg[], dx: number, dy: number): Seg[] => d.map(s =>
    s[0] === "M" ? M(s[1] + dx, s[2] + dy) : s[0] === "L" ? L(s[1] + dx, s[2] + dy) :
    s[0] === "Q" ? Q(s[1] + dx, s[2] + dy, s[3] + dx, s[4] + dy) : Z());

interface Shape2D { path: Seg[]; c: V2; a: V2; b: V2; la: number; lb: number }

function shape2D(poly: V2[]): Shape2D {
    let mx = 0, my = 0;
    poly.forEach(p => { mx += p[0]; my += p[1]; }); mx /= poly.length; my /= poly.length;
    let sxx = 0, sxy = 0, syy = 0;
    poly.forEach(p => { const x = p[0] - mx, y = p[1] - my; sxx += x * x; sxy += x * y; syy += y * y; });
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let a: V2 = [Math.cos(ang), Math.sin(ang)], b: V2 = [-a[1], a[0]];
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    poly.forEach(p => {
        const x = p[0] - mx, y = p[1] - my, pa = x * a[0] + y * a[1], pb = x * b[0] + y * b[1];
        amin = Math.min(amin, pa); amax = Math.max(amax, pa); bmin = Math.min(bmin, pb); bmax = Math.max(bmax, pb);
    });
    let la = (amax - amin) / 2, lb = (bmax - bmin) / 2;
    const c: V2 = [mx + a[0] * (amax + amin) / 2 + b[0] * (bmax + bmin) / 2, my + a[1] * (amax + amin) / 2 + b[1] * (bmax + bmin) / 2];
    if (lb > la) { [la, lb] = [lb, la]; [a, b] = [b, a]; }
    return { path: smoothClosed(poly), c, a, b, la: Math.max(la, 0.5), lb: Math.max(lb, 0.5) };
}

// =====================================================================
// 3) Farben und Stile
// =====================================================================
function hex(c: string | undefined, fb: string): [number, number, number] {
    const m = /^#?([0-9a-f]{6})$/i.exec((c ?? "").trim()) ?? /^#?([0-9a-f]{6})$/i.exec(fb)!;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (r: number[]) => "#" + r.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mix = (c: string, t: number, to: number) => toHex(hex(c, "#888888").map(v => v + (to - v) * t));
const tint = (c: string, t: number) => mix(c, t, 255);
const shade = (c: string, t: number) => mix(c, t, 0);

const LIGHT: V2 = (() => { const x = -0.55, y = -0.83, l = Math.hypot(x, y); return [x / l, y / l] as V2; })();

interface Look { fill: string; edge: string; op: number; lw: number; dash?: number[]; style: OrbitalStyle }

function ellipseMatrix(s: Shape2D, k: number): [number, number, number, number, number, number] {
    return [s.a[0] * s.la * k, s.a[1] * s.la * k, s.b[0] * s.lb * k, s.b[1] * s.lb * k, s.c[0], s.c[1]];
}

function styledPrims(s: Shape2D, look: Look, clip: Seg[][]): Prim[] {
    const P = s.path, op = look.op, C = look.fill;
    const ca = (...extra: Seg[][]) => clip.length || extra.length ? [...clip, ...extra] : undefined;
    // Vektor vom Zentrum zur Lichtseite des Lappens
    let o: V2 = [s.a[0] * (LIGHT[0] * s.a[0] + LIGHT[1] * s.a[1]) * s.la + s.b[0] * (LIGHT[0] * s.b[0] + LIGHT[1] * s.b[1]) * s.lb,
                 s.a[1] * (LIGHT[0] * s.a[0] + LIGHT[1] * s.a[1]) * s.la + s.b[1] * (LIGHT[0] * s.b[0] + LIGHT[1] * s.b[1]) * s.lb];
    if (Math.hypot(o[0], o[1]) < 1) o = [LIGHT[0] * s.lb, LIGHT[1] * s.lb];
    const at = (k: number): V2 => [s.c[0] + o[0] * k, s.c[1] + o[1] * k];
    const outline: Prim = { d: P, stroke: true, strokeColor: look.edge, lw: look.lw, dash: look.dash, clip: ca() };

    if (look.style === "flat") {
        return [{ d: P, fillColor: C === "#ffffff" ? C : tint(C, 0.55), fillOpacity: op, stroke: true,
                  strokeColor: look.edge, lw: look.lw, dash: look.dash, clip: ca() }];
    }

    if (look.style === "comic") {
        const off = s.lb * 0.34;
        return [
            { d: P, fillColor: shade(C, 0.32), fillOpacity: op, stroke: false, clip: ca() },
            { d: shift(P, LIGHT[0] * off, LIGHT[1] * off), fillColor: C, fillOpacity: op, stroke: false, clip: ca(P) },
            { d: ellipsePath(at(0.5), s.a, s.b, s.la * 0.22, s.lb * 0.1), fillColor: "#ffffff", fillOpacity: 0.95 * op, stroke: false, clip: ca(P) },
            outline,
        ];
    }

    // --- Glas: Fresnel-Rand, Volumenverlauf, Reflexe ---
    const W = "#ffffff";
    return [
        { d: P, stroke: false, clip: ca(),
          paint: { type: "radial", cx: 0, cy: 0, r: 1, m: ellipseMatrix(s, 1.04), stops: [
              { o: 0, c: tint(C, 0.55), a: 0.30 * op }, { o: 0.55, c: tint(C, 0.2), a: 0.52 * op },
              { o: 0.85, c: C, a: 0.8 * op }, { o: 1, c: shade(C, 0.25), a: 0.93 * op }] } },
        { d: P, stroke: false, clip: ca(),
          paint: { type: "linear", x1: at(1)[0], y1: at(1)[1], x2: at(-1)[0], y2: at(-1)[1], stops: [
              { o: 0, c: W, a: 0.35 * op }, { o: 0.45, c: W, a: 0 }, { o: 0.55, c: shade(C, 0.4), a: 0 },
              { o: 1, c: shade(C, 0.45), a: 0.35 * op }] } },
        { d: ellipsePath(at(-0.55), s.a, s.b, s.la * 0.35, s.lb * 0.22), stroke: false, clip: ca(P),
          paint: { type: "radial", cx: 0, cy: 0, r: 1, m: [s.a[0] * s.la * 0.35, s.a[1] * s.la * 0.35, s.b[0] * s.lb * 0.22, s.b[1] * s.lb * 0.22, at(-0.55)[0], at(-0.55)[1]],
                   stops: [{ o: 0, c: W, a: 0.45 * op }, { o: 1, c: W, a: 0 }] } },
        { d: ellipsePath(at(0.45), s.a, s.b, s.la * 0.38, s.lb * 0.26), stroke: false, clip: ca(P),
          paint: { type: "radial", cx: 0, cy: 0, r: 1, m: [s.a[0] * s.la * 0.38, s.a[1] * s.la * 0.38, s.b[0] * s.lb * 0.26, s.b[1] * s.lb * 0.26, at(0.45)[0], at(0.45)[1]],
                   stops: [{ o: 0, c: W, a: 0.95 * op }, { o: 0.4, c: W, a: 0.6 * op }, { o: 1, c: W, a: 0 }] } },
        { d: ellipsePath(at(0.62), s.a, s.b, Math.max(1.2, s.la * 0.07), Math.max(1, s.lb * 0.06)),
          fillColor: W, fillOpacity: 0.95 * op, stroke: false, clip: ca(P) },
        { ...outline, strokeOpacity: 0.9 * op },
    ];
}

// =====================================================================
// 4) Zusammenbau
// =====================================================================
const primCache = new Map<string, Prim[]>();

export function buildOrbital(g: Graphic): Prim[] {
    const style = (g.orbStyle ?? ORBITAL_DEFAULTS.orbStyle) as OrbitalStyle;
    const width = Math.max(0.2, Math.min(1.5, g.lobeWidth ?? ORBITAL_DEFAULTS.lobeWidth));
    const key = [g.orbital, g.x1, g.y1, g.x2, g.y2, g.tilt, g.spin, width, style, g.colorPos, g.colorNeg,
                 g.phaseFill, g.dashed, g.opacity, g.lineWidth, g.color].join("|");
    const hit = primCache.get(key); if (hit) return hit;

    const preset = orbitalPreset(g.orbital);
    const v = makeView(g);
    const pos = g.colorPos ?? ORBITAL_DEFAULTS.colorPos, neg = g.colorNeg ?? ORBITAL_DEFAULTS.colorNeg;
    const phase = g.phaseFill ?? "both";
    const lw = g.lineWidth ?? 2;
    const dash = g.dashed ? [lw * 2.5 + 2, lw * 2 + 2] : undefined;
    const lwMul = style === "comic" ? 1.4 : 0.6;
    const edgeOf = (phaseColor: string) =>
        style === "comic" ? (g.color || "#000000") : shade(phaseColor, style === "glass" ? 0.35 : 0.25);

    type Item = { depth: number; prims: Prim[] };
    const back: Item[] = [], mid: Item[] = [], front: Item[] = [];
    const ringFronts: { depth: number; shp: Shape2D; look: Look; half: Seg[] }[] = [];
    const lobePaths: Seg[][] = [];
    const BIG = 4 * v.L + 50;

    for (const c of components(preset, width)) {
        const phaseColor = c.sign > 0 ? pos : neg;
        const fill = phase === "none" || (phase === "pos" && c.sign < 0) ? "#ffffff" : phaseColor;
        const look: Look = { fill, edge: edgeOf(phase === "both" ? phaseColor : pos),
                             op: Math.max(0, Math.min(1, g.opacity ?? 1)), lw: lwMul, dash, style };

        const pv = c.pts.map(p => toView(v, p));
        const depth = pv.reduce((a, q) => a + q[2], 0) / pv.length;
        const poly = decimate(hull(pv.map(q => toScreen(v, q))), Math.max(1.5, v.L * 0.035));
        if (poly.length < 3) continue;
        const shp = shape2D(poly);

        if (c.kind === "ring") {
            // Ring in hintere und vordere Hälfte teilen, damit er die Lappen umschließt
            const av = toView(v, c.axis);
            const s: V2 = [av[0] * v.right[0] + av[1] * v.up[0], av[0] * v.right[1] + av[1] * v.up[1]];
            const sl = Math.hypot(s[0], s[1]);
            if (sl > 0.15 && Math.abs(av[2]) > 0.02) {
                const n: V2 = [-Math.sign(av[2]) * s[0] / sl, -Math.sign(av[2]) * s[1] / sl], t: V2 = [-n[1], n[0]];
                const c2 = toScreen(v, toView(v, [c.axis[0] * c.h, c.axis[1] * c.h, c.axis[2] * c.h]));
                // Ring zuerst komplett hinter die Lappen; die vordere Hälfte wird später nur dort
                // erneut gezeichnet, wo sie Lappen überdeckt (keine Naht an der Teilungslinie)
                const front1: Seg[] = [M(c2[0] + t[0] * BIG, c2[1] + t[1] * BIG), L(c2[0] - t[0] * BIG, c2[1] - t[1] * BIG),
                    L(c2[0] - t[0] * BIG + n[0] * BIG, c2[1] - t[1] * BIG + n[1] * BIG),
                    L(c2[0] + t[0] * BIG + n[0] * BIG, c2[1] + t[1] * BIG + n[1] * BIG), Z()];
                back.push({ depth, prims: styledPrims(shp, look, []) });
                ringFronts.push({ depth, shp, look, half: front1 });
                continue;
            }
        }
        lobePaths.push(shp.path);
        mid.push({ depth, prims: styledPrims(shp, look, []) });
    }

    // Vereinigung aller Lappenkonturen als ein Clip-Pfad (nonzero, gleiche Umlaufrichtung)
    const lobeUnion: Seg[] = lobePaths.flat();
    if (lobeUnion.length)
        for (const r of ringFronts) front.push({ depth: r.depth, prims: styledPrims(r.shp, r.look, [r.half, lobeUnion]) });

    const byDepth = (a: Item, b: Item) => a.depth - b.depth;
    const prims = [...back.sort(byDepth), ...mid.sort(byDepth), ...front.sort(byDepth)].flatMap(i => i.prims);
    if (primCache.size > 400) primCache.clear();
    primCache.set(key, prims);
    return prims;
}

// =====================================================================
// 3D-Drehung eines Orbitals (mit dem Molekül, Modus "3D Rotation")
// Orientierung = Achse in 2D (x1→x2), Neigung (tilt) und Eigendrehung (spin). Als Matrix lokal → Zeichenfläche
// (x rechts, y unten, z zum Betrachter) drehen und wieder in diese drei Größen zerlegen.
// =====================================================================
type Vec3 = [number, number, number];
export function rotateOrbital3D(g: Graphic, rot: (v: Vec3) => Vec3) {
    const dx = g.x2 - g.x1, dy = g.y2 - g.y1, L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L;
    const e = (g.tilt ?? ORBITAL_DEFAULTS.tilt) * Math.PI / 180, s = (g.spin ?? ORBITAL_DEFAULTS.spin) * Math.PI / 180;
    const ce = Math.cos(e), se = Math.sin(e), cs = Math.cos(s), ss = Math.sin(s);
    // Bild der lokalen Achsen: (X, U, D) = T·S·p, Zeichenfläche = X·right + U·up + D·(0,0,1)
    const canvasOf = (X: number, U: number, D: number): Vec3 => [X * -uy + U * ux, X * ux + U * uy, D];
    const viewOf = (p: Vec3): Vec3 => {
        const x = p[0] * cs - p[1] * ss, y = p[0] * ss + p[1] * cs, z = p[2];
        return [x, y * se + z * ce, -y * ce + z * se];
    };
    const zc = rot(canvasOf(...viewOf([0, 0, 1])));
    const xc = rot(canvasOf(...viewOf([1, 0, 0])));
    // Neue Achse und Neigung aus dem Bild der lokalen z-Achse
    const ce2 = Math.hypot(zc[0], zc[1]);
    let nx = ux, ny = uy;
    if (ce2 > 1e-6) { nx = zc[0] / ce2; ny = zc[1] / ce2; }
    const e2 = Math.atan2(zc[2], ce2), se2 = Math.sin(e2), cE2 = Math.cos(e2);
    // Eigendrehung aus dem Bild der lokalen x-Achse
    const X = xc[0] * -ny + xc[1] * nx, U = xc[0] * nx + xc[1] * ny, D = xc[2];
    const s2 = Math.atan2(U * se2 - D * cE2, X);
    g.x2 = g.x1 + nx * L; g.y2 = g.y1 + ny * L;
    g.tilt = Math.round(e2 * 180 / Math.PI * 10) / 10;
    g.spin = Math.round(s2 * 180 / Math.PI * 10) / 10;
}
