// src/chemistry/eht/overlap.ts
// Exakte Überlappungsintegrale zwischen Slater-Orbitalen (s, p, d, f; beliebige n und Exponenten).
// Das Paar wird in elliptischen Koordinaten ξ, η integriert: in ξ bleibt Polynom · e^-t (Gauß-Laguerre, exakt),
// in η Polynom · e^-βη (Gauß-Legendre). Danach Drehung vom Bindungs- ins Molekülsystem.

export type Vec3 = [number, number, number];

// Reelle Kugelflächenfunktionen, Reihenfolge je l; m = Betrag der z-Komponente
export const AO_M: number[][] = [[0], [1, 1, 0], [0, 1, 1, 2, 2], [0, 1, 1, 2, 2, 3, 3]];
export const AO_NAME: string[][] = [
    ["s"], ["px", "py", "pz"], ["dz²", "dxz", "dyz", "dx²−y²", "dxy"],
    ["fz³", "fxz²", "fyz²", "fz(x²−y²)", "fxyz", "fx(x²−3y²)", "fy(3x²−y²)"],
];
const PI = Math.PI;
const Y0 = Math.sqrt(1 / (4 * PI)), Y1 = Math.sqrt(3 / (4 * PI));
const Y20 = Math.sqrt(5 / (16 * PI)), Y2 = Math.sqrt(15 / (4 * PI));
const Y30 = Math.sqrt(7 / (16 * PI)), Y31 = Math.sqrt(21 / (32 * PI)), Y32 = Math.sqrt(105 / (4 * PI)), Y33 = Math.sqrt(35 / (32 * PI));

// Winkelanteil für einen Einheitsvektor
export function realY(l: number, x: number, y: number, z: number): number[] {
    switch (l) {
        case 0: return [Y0];
        case 1: return [Y1 * x, Y1 * y, Y1 * z];
        case 2: return [Y20 * (3 * z * z - 1), Y2 * x * z, Y2 * y * z, Y2 / 2 * (x * x - y * y), Y2 * x * y];
        case 3: return [Y30 * z * (5 * z * z - 3), Y31 * x * (5 * z * z - 1), Y31 * y * (5 * z * z - 1),
                        Y32 / 2 * z * (x * x - y * y), Y32 * x * y * z, Y33 * x * (x * x - 3 * y * y), Y33 * y * (3 * x * x - y * y)];
    }
    throw new Error(`l = ${l} not supported`);
}

// θ-Anteil, normiert auf ∫Θ² d(cos θ) = 1; Vorzeichen wie in realY
function theta(l: number, m: number, c: number, s: number): number {
    switch (l * 10 + m) {
        case 0:  return Math.SQRT1_2;
        case 10: return Math.sqrt(3 / 2) * c;
        case 11: return Math.sqrt(3 / 4) * s;
        case 20: return Math.sqrt(5 / 8) * (3 * c * c - 1);
        case 21: return Math.sqrt(15 / 4) * s * c;
        case 22: return Math.sqrt(15 / 16) * s * s;
        case 30: return Math.sqrt(7 / 8) * c * (5 * c * c - 3);
        case 31: return Math.sqrt(21 / 32) * s * (5 * c * c - 1);
        case 32: return Math.sqrt(105 / 16) * s * s * c;
        case 33: return Math.sqrt(35 / 32) * s * s * s;
    }
    return 0;
}

export function stoNorm(n: number, zeta: number): number {
    let f = 1;
    for (let i = 2; i <= 2 * n; i++) f *= i;
    return Math.pow(2 * zeta, n + 0.5) / Math.sqrt(f);
}

interface Rule { x: number[]; w: number[] }

function legendre(n: number): Rule {
    const x: number[] = [], w: number[] = [];
    for (let i = 0; i < n; i++) {
        let z = Math.cos(PI * (i + 0.75) / (n + 0.5)), dp = 1;
        for (let it = 0; it < 100; it++) {
            let p0 = 1, p1 = z;
            for (let k = 2; k <= n; k++) [p0, p1] = [p1, ((2 * k - 1) * z * p1 - (k - 1) * p0) / k];
            dp = n * (z * p1 - p0) / (z * z - 1);
            const d = p1 / dp;
            z -= d;
            if (Math.abs(d) < 1e-15) break;
        }
        x.push(z); w.push(2 / ((1 - z * z) * dp * dp));
    }
    return { x, w };
}

// Nullstellen von L_n: Startwerte nach Stroud/Secrest, Newton mit Abspaltung der schon gefundenen
function laguerre(n: number): Rule {
    const x: number[] = [], w: number[] = [];
    const eval2 = (k: number, z: number): [number, number] => {      // L_k, L_(k-1)
        let p0 = 1, p1 = 1 - z;
        for (let j = 2; j <= k; j++) [p0, p1] = [p1, ((2 * j - 1 - z) * p1 - (j - 1) * p0) / j];
        return [p1, p0];
    };
    for (let i = 0; i < n; i++) {
        let z = i === 0 ? 3 / (1 + 2.4 * n) : i === 1 ? x[0] + 15 / (1 + 2.5 * n)
            : x[i - 1] + (1 + 2.55 * (i - 1)) / (1.9 * (i - 1)) * (x[i - 1] - x[i - 2]);
        for (let it = 0; it < 200; it++) {
            const [p, q] = eval2(n, z);
            const dp = n * (p - q) / z;
            const f = p / dp;
            const d = f / (1 - f * x.reduce((s, r) => s + 1 / (z - r), 0));
            z -= d;
            if (Math.abs(d) < 1e-14 * z) break;
        }
        const next = eval2(n + 1, z)[0];
        x.push(z); w.push(z / ((n + 1) * (n + 1) * next * next));
    }
    return { x, w };
}

const LAG = laguerre(10);                                   // exakt bis Grad 19, gebraucht wird höchstens n1 + n2 + 2 = 16
const LEG = [24, 48, 96, 192].map(legendre);

// Radial- und θ-Integral im Bindungssystem: Atom A im Ursprung, B auf +z im Abstand R (Bohr), beide z-Achsen gleich gerichtet.
// Ergebnis je m = 0 … min(l1, l2)
export function axialOverlap(n1: number, l1: number, z1: number, n2: number, l2: number, z2: number, R: number): number[] {
    const mMax = Math.min(l1, l2);
    const out = new Array<number>(mMax + 1).fill(0);
    const a = R * (z1 + z2) / 2, b = R * (z1 - z2) / 2;
    const leg = LEG[Math.abs(b) < 6 ? 0 : Math.abs(b) < 25 ? 1 : Math.abs(b) < 80 ? 2 : 3];
    const pre = stoNorm(n1, z1) * stoNorm(n2, z2) * Math.pow(R / 2, n1 + n2 + 1) / a;
    for (let i = 0; i < LAG.x.length; i++) {
        const xi = 1 + LAG.x[i] / a;
        for (let j = 0; j < leg.x.length; j++) {
            const eta = leg.x[j];
            const p = xi + eta, q = xi - eta;               // 2 r_A / R und 2 r_B / R
            const rho = Math.sqrt((xi * xi - 1) * (1 - eta * eta));
            const f = LAG.w[i] * leg.w[j] * Math.exp(-a - b * eta) * Math.pow(p, n1) * Math.pow(q, n2);
            const ca = (1 + xi * eta) / p, sa = rho / p, cb = (xi * eta - 1) / q, sb = rho / q;
            for (let m = 0; m <= mMax; m++) out[m] += f * theta(l1, m, ca, sa) * theta(l2, m, cb, sb);
        }
    }
    return out.map(v => v * pre);
}

function invert(a: number[][]): number[][] {
    const n = a.length, m = a.map((r, i) => [...r, ...r.map((_, j) => i === j ? 1 : 0)]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
        [m[c], m[p]] = [m[p], m[c]];
        const d = m[c][c];
        for (let k = 0; k < 2 * n; k++) m[c][k] /= d;
        for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c]; if (f) for (let k = 0; k < 2 * n; k++) m[r][k] -= f * m[c][k]; }
    }
    return m.map(r => r.slice(n));
}

// Stützrichtungen, an denen die 2l+1 Funktionen linear unabhängig sind; daraus folgt die Drehmatrix ohne Wigner-Formeln
const DIRS: Vec3[] = ([[1, 2, 3], [-3, 1, 2], [2, -3, 1], [1, 1, -4], [4, -1, 1], [-1, 5, 2], [3, 3, -1]] as Vec3[])
    .map(v => { const n = Math.hypot(...v); return [v[0] / n, v[1] / n, v[2] / n] as Vec3; });
const Y_INV = [0, 1, 2, 3].map(l => {
    const pts = DIRS.slice(0, 2 * l + 1).map(d => realY(l, ...d));
    return invert(pts[0].map((_, i) => pts.map(p => p[i])));
});

// Achsen des Bindungssystems (ez = Bindungsrichtung) als Spalten
export function bondFrame(ez: Vec3): [Vec3, Vec3, Vec3] {
    const h: Vec3 = Math.abs(ez[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let ex: Vec3 = [h[1] * ez[2] - h[2] * ez[1], h[2] * ez[0] - h[0] * ez[2], h[0] * ez[1] - h[1] * ez[0]];
    const n = Math.hypot(...ex);
    ex = [ex[0] / n, ex[1] / n, ex[2] / n];
    const ey: Vec3 = [ez[1] * ex[2] - ez[2] * ex[1], ez[2] * ex[0] - ez[0] * ex[2], ez[0] * ex[1] - ez[1] * ex[0]];
    return [ex, ey, ez];
}

// D[i][k]: Anteil der Funktion k im Bindungssystem an der Funktion i im Molekülsystem
export function rotation(l: number, [ex, ey, ez]: [Vec3, Vec3, Vec3]): number[][] {
    if (l === 0) return [[1]];
    const n = 2 * l + 1, inv = Y_INV[l];
    const y = DIRS.slice(0, n).map(u => realY(l,
        ex[0] * u[0] + ey[0] * u[1] + ez[0] * u[2],
        ex[1] * u[0] + ey[1] * u[1] + ez[1] * u[2],
        ex[2] * u[0] + ey[2] * u[1] + ez[2] * u[2]));
    const D: number[][] = [];
    for (let i = 0; i < n; i++) {
        D.push([]);
        for (let k = 0; k < n; k++) { let s = 0; for (let p = 0; p < n; p++) s += y[p][i] * inv[p][k]; D[i].push(s); }
    }
    return D;
}
