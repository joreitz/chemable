// src/chemistry/eht/index.ts
// Extended Hückel: Valenz-Slaterbasis, H_ij nach Wolfsberg-Helmholz, Löwdin-Orthogonalisierung (S^-1/2 H S^-1/2).
// Aufbau und MO-Charakter nach dem Rust-Projekt EHC, mit exakten Überlappungen (overlap.ts), d-/f-Schalen und
// der gewichteten Wolfsberg-Helmholz-Formel. Energien stimmen mit YAeHMOP/RDKit überein (test/eht.test.js).
import { Matrix, EigenvalueDecomposition } from "ml-matrix";
import { periodicTable } from "../../pse";
import { isHFreeMetal } from "../../chemistry";
import { EHT_PARAMS } from "./params";
import { AO_M, Vec3, axialOverlap, bondFrame, rotation } from "./overlap";

export interface EhtAtom { el: string; x: number; y: number; z: number }                  // Å
export interface EhtInput { atoms: EhtAtom[]; charge: number; unpaired?: number | null }  // unpaired: null = automatisch
export interface Ao { atom: number; n: number; l: number; k: number; hii: number; zeta: [number, number][] }
export interface Mo {
    energy: number;            // eV
    occ: number;               // 0, 1, 2
    label: string;             // HOMO−1, SOMO, LUMO …
    type: string;              // π, π*, n, σ, σ*, p, d, f
    parts: { atom: number; share: number }[];   // Löwdin-Anteile der wichtigsten Atome
    c: number[];               // Koeffizienten in der AO-Basis
}
export interface EhtResult {
    atoms: EhtAtom[];
    aos: Ao[];
    mos: Mo[];                 // nach Energie aufsteigend
    electrons: number;
    unpaired: number;
    homo: number;              // Index des höchsten besetzten MO
    lumo: number;              // Index des tiefsten leeren MO, −1 wenn keins
}

export const BOHR = 0.529177210903;
const K_WH = 1.75;
const DEGENERATE = 0.01;       // eV: darunter gelten MOs als entartet
const MINUS = "−";

const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);
const unit = (v: Vec3): Vec3 => { const n = norm(v) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function missingElements(atoms: EhtAtom[]): string[] {
    return [...new Set(atoms.map(a => a.el))].filter(el => !EHT_PARAMS[el]);
}

export function buildBasis(atoms: EhtAtom[]): Ao[] {
    const aos: Ao[] = [];
    atoms.forEach((a, atom) => {
        for (const [n, l, hii, zeta] of EHT_PARAMS[a.el].shells)
            for (let k = 0; k < 2 * l + 1; k++) aos.push({ atom, n, l, k, hii, zeta });
    });
    return aos;
}

export function overlapMatrix(atoms: EhtAtom[], aos: Ao[]): Matrix {
    const S = Matrix.eye(aos.length, aos.length);
    // Schalen eines Atoms: Index der ersten Funktion
    const shells: number[][] = atoms.map(() => []);
    aos.forEach((o, i) => { if (o.k === 0) shells[o.atom].push(i); });
    for (let A = 0; A < atoms.length; A++) for (let B = A + 1; B < atoms.length; B++) {
        const d: Vec3 = [atoms[B].x - atoms[A].x, atoms[B].y - atoms[A].y, atoms[B].z - atoms[A].z];
        const R = norm(d) / BOHR;
        if (R < 0.6) throw new Error(`Atoms ${atoms[A].el}${A + 1} and ${atoms[B].el}${B + 1} are on top of each other.`);
        const frame = bondFrame(unit(d));
        const rot: (number[][] | undefined)[] = [];
        const D = (l: number) => rot[l] ??= rotation(l, frame);
        for (const i of shells[A]) for (const j of shells[B]) {
            const p = aos[i], q = aos[j];
            const s = new Array<number>(Math.min(p.l, q.l) + 1).fill(0);
            for (const [z1, c1] of p.zeta) for (const [z2, c2] of q.zeta) {
                if (Math.min(z1, z2) * R > 25) continue;             // kleiner als 1e-8
                axialOverlap(p.n, p.l, z1, q.n, q.l, z2, R).forEach((v, m) => { s[m] += c1 * c2 * v; });
            }
            const Dp = D(p.l), Dq = D(q.l), mp = AO_M[p.l], mq = AO_M[q.l];
            // im Bindungssystem überlappen nur gleiche m mit gleicher Winkelfunktion (cos mφ bzw. sin mφ)
            const pairs: [number, number, number][] = [];
            for (let m = 0; m < s.length; m++) {
                const a = mp.flatMap((x, k) => x === m ? [k] : []), b = mq.flatMap((x, k) => x === m ? [k] : []);
                a.forEach((k, t) => pairs.push([k, b[t], s[m]]));
            }
            for (let u = 0; u < Dp.length; u++) for (let v = 0; v < Dq.length; v++) {
                let sum = 0;
                for (const [k, k2, val] of pairs) sum += Dp[u][k] * val * Dq[v][k2];
                S.set(i + u, j + v, sum); S.set(j + v, i + u, sum);
            }
        }
    }
    return S;
}

// Gewichtete Wolfsberg-Helmholz-Formel (Ammeter, Bürgi, Thibeault, Hoffmann 1978)
export function hamiltonian(aos: Ao[], S: Matrix): Matrix {
    const n = aos.length, H = new Matrix(n, n);
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) {
        const a = aos[i].hii, b = aos[j].hii;
        if (i === j) { H.set(i, i, a); continue; }
        const d2 = ((a - b) / (a + b)) ** 2;
        const h = (K_WH + d2 + d2 * d2 * (1 - K_WH)) * S.get(i, j) * (a + b) / 2;
        H.set(i, j, h); H.set(j, i, h);
    }
    return H;
}

export function runEht(input: EhtInput): EhtResult {
    const { atoms } = input;
    if (!atoms.length) throw new Error("No atoms.");
    const missing = missingElements(atoms);
    if (missing.length) throw new Error(`No EHT parameters for ${missing.join(", ")}.`);
    const electrons = atoms.reduce((s, a) => s + EHT_PARAMS[a.el].nel, 0) - input.charge;
    const aos = buildBasis(atoms), n = aos.length;
    if (electrons <= 0) throw new Error("No valence electrons left with this charge.");
    if (electrons > 2 * n) throw new Error("More electrons than the valence orbitals can hold.");

    const S = overlapMatrix(atoms, aos);
    const H = hamiltonian(aos, S);
    const es = new EigenvalueDecomposition(S, { assumeSymmetric: true });
    if (Math.min(...es.realEigenvalues) < 1e-7) throw new Error("Atoms are too close together, please check the geometry.");
    const U = es.eigenvectorMatrix;
    const power = (e: number) => U.clone().mulRowVector(es.realEigenvalues.map(v => Math.pow(v, e))).mmul(U.transpose());
    const X = power(-0.5), Shalf = power(0.5);
    const Hp = X.mmul(H).mmul(X);
    const eh = new EigenvalueDecomposition(Hp.add(Hp.transpose()).mul(0.5), { assumeSymmetric: true });

    const order = eh.realEigenvalues.map((_, i) => i).sort((a, b) => eh.realEigenvalues[a] - eh.realEigenvalues[b]);
    const energies = order.map(i => eh.realEigenvalues[i]);
    const V = order.map(i => eh.eigenvectorMatrix.getColumn(i));       // Löwdin-Koeffizienten
    alignDegenerate(atoms, aos, energies, V);
    // Vorzeichen festlegen: größter Koeffizient positiv
    for (const v of V) {
        const top = v.reduce((m, x) => Math.abs(x) > Math.abs(m) + 1e-6 ? x : m, 0);
        if (top < 0) v.forEach((x, i) => { v[i] = -x; });
    }

    const { occ, unpaired } = occupy(energies, electrons, input.unpaired ?? null);
    const homo = occ.reduce((h, o, i) => o ? i : h, 0);
    const lumo = homo + 1 < n ? homo + 1 : -1;
    const labels = moLabels(occ);
    const planes = localPlanes(atoms);
    const mos = V.map((v, i): Mo => {
        const c = X.mmul(Matrix.columnVector(v)).to1DArray();
        const share = new Array<number>(atoms.length).fill(0);
        v.forEach((x, m) => { share[aos[m].atom] += x * x; });
        const parts = share.map((s, atom) => ({ atom, share: s })).filter(p => p.share >= 0.05)
            .sort((a, b) => b.share - a.share).slice(0, 4);
        return { energy: energies[i], occ: occ[i], label: labels[i], type: moType(atoms, aos, planes, v, c, S, occ[i], share), parts, c };
    });
    return { atoms, aos, mos, electrons, unpaired, homo, lumo };
}

// Entartete MOs kommen aus der Diagonalisierung beliebig gemischt. Ausgerichtet an der Achse Schwerpunkt → entferntestes
// Atom ergibt sich die Lehrbuchform (Benzol e1g), bei linearen Molekülen trennt die Richtung der p-Orbitale (π_x, π_y).
function alignDegenerate(atoms: EhtAtom[], aos: Ao[], energies: number[], V: number[][]) {
    const c: Vec3 = [0, 0, 0];
    for (const a of atoms) { c[0] += a.x / atoms.length; c[1] += a.y / atoms.length; c[2] += a.z / atoms.length; }
    const rel = atoms.map(a => [a.x - c[0], a.y - c[1], a.z - c[2]] as Vec3);
    const far = rel.reduce((m, r) => norm(r) > norm(m) + 1e-3 ? r : m, [0, 0, 0] as Vec3);
    const R = norm(far);
    const ax: Vec3 = R > 1e-6 ? unit(far) : [0, 0, 1];
    const side = bondFrame(ax)[0];
    const w = rel.map(r => R > 1e-6 ? (dot(r, ax) / R) ** 2 : 0);
    for (let s = 0; s < energies.length;) {
        let e = s + 1;
        while (e < energies.length && energies[e] - energies[e - 1] < DEGENERATE) e++;
        const g = e - s;
        if (g > 1) {
            const O = new Matrix(g, g);
            const pSide = V.slice(s, e).map(v => aos.flatMap((o, i) => o.l === 1 && o.k === 0 ? [dot([v[i], v[i + 1], v[i + 2]], side)] : []));
            for (let i = 0; i < g; i++) for (let j = i; j < g; j++) {
                let t = 0;
                for (let m = 0; m < aos.length; m++) t += w[aos[m].atom] * V[s + i][m] * V[s + j][m];
                for (let m = 0; m < pSide[i].length; m++) t += 1e-3 * pSide[i][m] * pSide[j][m];
                O.set(i, j, t); O.set(j, i, t);
            }
            const ev = new EigenvalueDecomposition(O, { assumeSymmetric: true }).eigenvectorMatrix;
            const old = V.slice(s, e), oldE = energies.slice(s, e);
            const mixed = old.map((_, k) => ({
                e: oldE.reduce((sum, x, i) => sum + x * ev.get(i, k) ** 2, 0),
                v: old[0].map((_, m) => old.reduce((sum, v, i) => sum + v[m] * ev.get(i, k), 0)),
            })).sort((a, b) => a.e - b.e);
            mixed.forEach((x, k) => { energies[s + k] = x.e; V[s + k] = x.v; });
        }
        s = e;
    }
}

// Besetzung: Aufbauprinzip, in einem teilweise gefüllten entarteten Niveau Hundsche Regel. Eine passende Vorgabe
// (Zahl ungepaarter Elektronen) hat Vorrang.
export function occupy(energies: number[], electrons: number, unpaired: number | null): { occ: number[]; unpaired: number } {
    const n = energies.length, occ = new Array<number>(n).fill(0);
    if (unpaired !== null) {
        const pairs = (electrons - unpaired) / 2;
        if (unpaired < 0 || pairs < 0 || !Number.isInteger(pairs) || pairs + unpaired > n)
            throw new Error(`${unpaired} unpaired electrons do not fit ${electrons} valence electrons.`);
        occ.fill(2, 0, pairs); occ.fill(1, pairs, pairs + unpaired);
        return { occ, unpaired };
    }
    let left = electrons, open = 0;
    for (let s = 0; s < n && left > 0;) {
        let e = s + 1;
        while (e < n && energies[e] - energies[e - 1] < DEGENERATE) e++;
        for (let round = 0; round < 2; round++) for (let i = s; i < e && left > 0; i++) { occ[i]++; left--; }
        for (let i = s; i < e; i++) if (occ[i] === 1) open++;
        s = e;
    }
    return { occ, unpaired: open };
}

function moLabels(occ: number[]): string[] {
    const singles = occ.flatMap((o, i) => o === 1 ? [i] : []);
    const homo = occ.lastIndexOf(2), lumo = occ.indexOf(0);
    return occ.map((o, i) => {
        if (o === 1) return singles.length > 1 ? `SOMO ${singles.indexOf(i) + 1}` : "SOMO";
        if (o === 2) return i === homo ? "HOMO" : `HOMO${MINUS}${homo - i}`;
        return i === lumo ? "LUMO" : `LUMO+${i - lumo}`;
    });
}

// Lokale Ebene (Normale) oder Achse jedes Atoms: legt fest, welche p-Richtung dort π ist
type Local = { normal?: Vec3; axis?: Vec3 } | null;
function localPlanes(atoms: EhtAtom[]): Local[] {
    const r = (el: string) => (periodicTable[el]?.covSingleBondRadius || 130) / 100;
    const nb: Vec3[][] = atoms.map(() => []), idx: number[][] = atoms.map(() => []);
    for (let i = 0; i < atoms.length; i++) for (let j = i + 1; j < atoms.length; j++) {
        const d: Vec3 = [atoms[j].x - atoms[i].x, atoms[j].y - atoms[i].y, atoms[j].z - atoms[i].z];
        if (isHFreeMetal(atoms[i].el) || isHFreeMetal(atoms[j].el)) continue;     // sonst verlöre Cp am Metall seine Ebene
        if (norm(d) > 1.25 * (r(atoms[i].el) + r(atoms[j].el))) continue;
        const u = unit(d);
        nb[i].push(u); idx[i].push(j);
        nb[j].push([-u[0], -u[1], -u[2]]); idx[j].push(i);
    }
    const own = nb.map((u): Local => {
        if (u.length === 2) { const x = cross(u[0], u[1]); return norm(x) < 0.2 ? { axis: u[0] } : { normal: unit(x) }; }
        if (u.length === 3) {
            const x = cross([u[1][0] - u[0][0], u[1][1] - u[0][1], u[1][2] - u[0][2]], [u[2][0] - u[0][0], u[2][1] - u[0][1], u[2][2] - u[0][2]]);
            const nrm = unit(x);
            return Math.abs(dot(nrm, u[0])) < 0.25 ? { normal: nrm } : null;
        }
        return null;
    });
    // endständige Atome (C=O, C≡N) übernehmen die Ebene des Nachbarn; zweiatomige Moleküle haben nur die Achse
    return own.map((o, i) => nb[i].length !== 1 ? o : nb[idx[i][0]].length === 1 ? { axis: nb[i][0] } : own[idx[i][0]]);
}

// Elemente, an denen ein freies Elektronenpaar zu erwarten ist
const LONE_PAIR = new Set(["N", "O", "F", "P", "S", "Cl", "As", "Se", "Br", "Sb", "Te", "I"]);

// Charakter eines MO aus Löwdin-Anteilen und Überlappungspopulation (op > 0 bindend). Faustregeln, keine Symmetrieanalyse.
function moType(atoms: EhtAtom[], aos: Ao[], planes: Local[], v: number[], c: number[], S: Matrix, occ: number, share: number[]): string {
    let pi = 0, op = 0;
    const byL = [0, 0, 0, 0];
    aos.forEach((o, i) => {
        byL[o.l] += v[i] * v[i];
        const loc = planes[o.atom];
        if (o.l !== 1 || o.k !== 0 || !loc) return;
        const p: Vec3 = [v[i], v[i + 1], v[i + 2]];
        pi += loc.normal ? dot(p, loc.normal) ** 2 : dot(p, p) - dot(p, loc.axis!) ** 2;
    });
    for (let i = 0; i < aos.length; i++) for (let j = i + 1; j < aos.length; j++)
        if (aos[i].atom !== aos[j].atom) op += 2 * c[i] * c[j] * S.get(i, j);
    if (byL[3] > 0.5) return "f";
    // d auch dann, wenn das MO vor allem am Metall sitzt und dort d überwiegt (d/p-gemischte Grenzorbitale)
    const metal = share.reduce((m, x, i) => isHFreeMetal(atoms[i].el) && x > m ? x : m, 0);
    if (byL[2] > 0.5 || (metal > 0.5 && byL[2] > metal / 2)) return "d";
    const anti = Math.abs(op) < 0.05 ? occ === 0 : op < 0;
    const local = Math.max(...share);
    if (pi > 0.75 && local < 0.85) return anti ? "π*" : "π";
    if (pi > 0.75 && occ < 2) return "p";                                 // leeres oder einfach besetztes p (BR3, CH3•)
    const lone = share.reduce((s, x, i) => s + (LONE_PAIR.has(atoms[i].el) ? x : 0), 0);
    if (occ > 0 && op < 0.15 && (lone > 0.5 || local > 0.65)) return "n";
    return anti ? "σ*" : "σ";
}
