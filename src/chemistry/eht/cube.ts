// src/chemistry/eht/cube.ts
// Ein MO auf ein Gitter legen und als Gaussian-Cube ausgeben (für den Cube-Viewer).
import type { EhtResult } from "./index";
import { BOHR } from "./index";
import { EHT_PARAMS } from "./params";
import { realY, stoNorm } from "./overlap";

const PAD = 6.5;               // Rand um das Molekül (Bohr)
const STEP = 0.3;              // feinste Gitterweite (Bohr)
const MAX_POINTS = 250000;
const DR = 0.01;               // Schrittweite der Radialtabelle (Bohr)
const TAIL = 1e-5;             // kleinere Beiträge zählen nicht

const f6 = (v: number) => v.toFixed(6).padStart(12);

export interface Grid { origin: [number, number, number]; n: [number, number, number]; step: number; data: Float32Array }

export function moGrid(res: EhtResult, mo: number): Grid {
    const c = res.mos[mo].c;
    const pos = res.atoms.map(a => [a.x / BOHR, a.y / BOHR, a.z / BOHR]);
    const lo = [0, 1, 2].map(k => Math.min(...pos.map(p => p[k])) - PAD);
    const len = [0, 1, 2].map(k => Math.max(...pos.map(p => p[k])) + PAD - lo[k]);
    const step = Math.max(STEP, Math.cbrt(len[0] * len[1] * len[2] / MAX_POINTS));
    const [nx, ny, nz] = len.map(l => Math.ceil(l / step) + 1);
    const data = new Float32Array(nx * ny * nz);

    for (let i = 0; i < res.aos.length;) {
        const o = res.aos[i], size = 2 * o.l + 1, cs = c.slice(i, i + size);
        i += size;
        const big = Math.max(...cs.map(Math.abs));
        if (big < 1e-6) continue;
        // Radialteil tabellieren; Reichweite = letzter Punkt über TAIL
        const nk = o.zeta.map(([z, k]) => [z, k * stoNorm(o.n, z)]);
        const radial: number[] = [];
        for (let r = 0, max = 0; ; r += DR) {
            const v = nk.reduce((s, [z, k]) => s + k * Math.exp(-z * r), 0) * Math.pow(r, o.n - 1);
            radial.push(v);
            max = Math.max(max, Math.abs(v));
            if (r > 40 || (max > 0 && Math.abs(v) < max && Math.abs(v) * big < TAIL)) break;
        }
        const reach = (radial.length - 2) * DR, P = pos[o.atom];
        const from = (k: number) => Math.max(0, Math.ceil((P[k] - reach - lo[k]) / step));
        const to = (k: number, n: number) => Math.min(n - 1, Math.floor((P[k] + reach - lo[k]) / step));
        for (let ix = from(0); ix <= to(0, nx); ix++) {
            const x = lo[0] + ix * step - P[0];
            for (let iy = from(1); iy <= to(1, ny); iy++) {
                const y = lo[1] + iy * step - P[1], xy = x * x + y * y;
                if (xy > reach * reach) continue;
                for (let iz = from(2); iz <= to(2, nz); iz++) {
                    const z = lo[2] + iz * step - P[2], r = Math.sqrt(xy + z * z);
                    if (r >= reach) continue;
                    const t = r / DR, k = Math.floor(t), R = radial[k] + (t - k) * (radial[k + 1] - radial[k]);
                    const q = r > 1e-9 ? 1 / r : 0;
                    let ang: number;
                    if (o.l === 0) ang = cs[0] * 0.28209479177387814;
                    else if (o.l === 1) ang = 0.4886025119029199 * q * (cs[0] * x + cs[1] * y + cs[2] * z);
                    else { const Y = realY(o.l, x * q, y * q, z * q); ang = 0; for (let m = 0; m < size; m++) ang += cs[m] * Y[m]; }
                    data[(ix * ny + iy) * nz + iz] += R * ang;
                }
            }
        }
    }
    return { origin: lo as [number, number, number], n: [nx, ny, nz], step, data };
}

export function moCube(res: EhtResult, mo: number): string {
    const { origin, n, step, data } = moGrid(res, mo);
    const m = res.mos[mo];
    const line = (k: number, v: number[]) => String(k).padStart(5) + v.map(f6).join("");
    const out = ["Chemable extended Hueckel", `${m.label.replace("−", "-")} ${m.energy.toFixed(3)} eV`, line(res.atoms.length, origin),
        line(n[0], [step, 0, 0]), line(n[1], [0, step, 0]), line(n[2], [0, 0, step])];
    for (const a of res.atoms) out.push(line(EHT_PARAMS[a.el].z, [0, a.x / BOHR, a.y / BOHR, a.z / BOHR]));
    for (let i = 0; i < data.length; i += 6) {
        let row = "";
        for (let k = i; k < Math.min(i + 6, data.length); k++) row += (data[k] < 0 ? " " : "  ") + data[k].toExponential(5);
        out.push(row);
    }
    return out.join("\n") + "\n";
}
