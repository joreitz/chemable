// src/analytics/mass.ts
// Exakte Masse für HRMS (monoisotopisch, häufigstes Isotop) und berechnete Elementaranalyse.
import { massOf } from "../chemistry/formula";

type Counts = Record<string, number>;

// Monoisotopische Massen (IUPAC/AME2020), häufigstes Isotop
const MONO: Record<string, number> = {
    H: 1.00782503, D: 2.01410178, Li: 7.01600344, B: 11.00930536, C: 12, N: 14.00307401, O: 15.99491462, F: 18.99840316,
    Na: 22.98976928, Mg: 23.9850417, Al: 26.98153853, Si: 27.97692653, P: 30.97376199, S: 31.97207117, Cl: 34.96885268,
    K: 38.96370649, Ca: 39.96259086, Sc: 44.95590828, Ti: 47.94794198, V: 50.94395704, Cr: 51.94050623, Mn: 54.93804391,
    Fe: 55.93493633, Co: 58.93319429, Ni: 57.93534241, Cu: 62.92959772, Zn: 63.92914201, Ga: 68.9255735, Ge: 73.92117776,
    As: 74.92159457, Se: 79.9165218, Br: 78.9183376, Rb: 84.91178974, Sr: 87.9056125, Y: 88.9058403, Zr: 89.9046977,
    Nb: 92.906373, Mo: 97.90540482, Ru: 101.9043441, Rh: 102.905498, Pd: 105.9034804, Ag: 106.9050916, Cd: 113.90336509,
    In: 114.903878776, Sn: 119.90220163, Sb: 120.903812, Te: 129.906222748, I: 126.9044719, Cs: 132.905451961,
    Ba: 137.905247, La: 138.9063563, Ce: 139.9054431, Nd: 141.907729, Sm: 151.9197397, Eu: 152.921238, Gd: 157.9241123,
    Yb: 173.9388664, Lu: 174.9407752, Hf: 179.946557, Ta: 180.9479958, W: 183.95093092, Re: 186.9557501, Os: 191.961477,
    Ir: 192.9629216, Pt: 194.9647917, Au: 196.96656879, Hg: 201.9706434, Tl: 204.9744278, Pb: 207.9766525, Bi: 208.9803991,
};
export const ELECTRON = 0.000548579909;

// "C₉H₁₀O₂", "C9H10NaO2", "(C6H5)3P" → Anzahlen
export function parseFormula(f: string): Counts | null {
    let s = f.replace(/[₀-₉]/g, c => String(c.charCodeAt(0) - 0x2080)).replace(/<\/?su[bp]>/g, "").replace(/\s+/g, "");
    if (!s) return null;
    const parse = (str: string): Counts | null => {
        const out: Counts = {};
        let i = 0;
        const add = (c: Counts, k: number) => { for (const e in c) out[e] = (out[e] ?? 0) + c[e] * k; };
        while (i < str.length) {
            if (str[i] === "(") {
                let depth = 1, j = i + 1;
                while (j < str.length && depth) { if (str[j] === "(") depth++; else if (str[j] === ")") depth--; j++; }
                const inner = parse(str.slice(i + 1, j - 1)); if (!inner) return null;
                const m = /^\d+/.exec(str.slice(j)); add(inner, m ? +m[0] : 1); i = j + (m ? m[0].length : 0);
                continue;
            }
            const m = /^([A-Z][a-z]?)(\d*)/.exec(str.slice(i));
            if (!m) return null;
            out[m[1]] = (out[m[1]] ?? 0) + (m[2] ? +m[2] : 1);
            i += m[0].length;
        }
        return out;
    };
    return parse(s);
}

// Hill-Reihenfolge: C, H, dann alphabetisch (ohne C alles alphabetisch)
export function hillString(c: Counts): string {
    const keys = Object.keys(c).filter(k => c[k] > 0);
    const order = keys.includes("C") ? ["C", ...(keys.includes("H") ? ["H"] : []), ...keys.filter(k => k !== "C" && k !== "H").sort()] : keys.sort();
    return order.map(k => k + (c[k] === 1 ? "" : c[k])).join("");
}

export function monoMass(c: Counts): number | null {
    let m = 0;
    for (const e in c) { if (MONO[e] == null) return null; m += MONO[e] * c[e]; }
    return m;
}

// Ion aus Summenformel: "[M+Na]+", "[M−H]−", "[2M+Na]+", "[M+2H]2+", "[M]+•", "[M+NH4]+", "[M−Cl]+"
export function ionOf(formula: string, ion: string): { formula: string; mz: number } | null {
    const M = parseFormula(formula);
    const m = /^\[(\d*)M((?:\s*[+\-−]\s*\d*[A-Za-z0-9()]+)*)\]\s*(\d*)\s*([+\-−])\s*•?$/.exec(ion.trim());
    if (!M || !m) return null;
    const n = m[1] ? +m[1] : 1, z = m[3] ? +m[3] : 1, sign = m[4] === "+" ? 1 : -1;
    const c: Counts = {};
    for (const e in M) c[e] = M[e] * n;
    for (const part of m[2].matchAll(/([+\-−])\s*(\d*)([A-Za-z0-9()]+)/g)) {
        const k = (part[1] === "+" ? 1 : -1) * (part[2] ? +part[2] : 1);
        const a = parseFormula(part[3]); if (!a) return null;
        for (const e in a) c[e] = (c[e] ?? 0) + a[e] * k;
    }
    if (Object.values(c).some(v => v < 0)) return null;
    const mass = monoMass(c);
    if (mass == null) return null;
    return { formula: hillString(c), mz: (mass - sign * z * ELECTRON) / z };
}

// Ionenformel als Formel + Addukt ("C3H6OH" für [M+H]+, "C3H6ONa"), damit man das Molekül wiedererkennt.
// Verluste ([M−H]−, [M+H−H2O]+) lassen sich so nicht schreiben: dann null (die zusammengefasste Formel gilt)
export function adductFormula(formula: string, ion: string): string | null {
    const M = parseFormula(formula);
    const m = /^\[(\d*)M((?:\s*[+\-−]\s*\d*[A-Za-z0-9()]+)*)\]/.exec(ion.trim());
    if (!M || !m || /[\-−]/.test(m[2])) return null;
    const n = m[1] ? +m[1] : 1;
    const c: Counts = {};
    for (const e in M) c[e] = M[e] * n;
    const adds = [...m[2].matchAll(/\+\s*(\d*)([A-Za-z0-9()]+)/g)].map(p => !p[1] || p[1] === "1" ? p[2] : /^[A-Z][a-z]?$/.test(p[2]) ? p[2] + p[1] : `(${p[2]})${p[1]}`);
    return adds.length ? hillString(c) + adds.join("") : null;
}

// Berechnete Elementaranalyse (C, H, N, S – wie üblich angegeben)
export function eaCalcd(formula: string, elements = ["C", "H", "N", "S"]): string {
    const c = parseFormula(formula); if (!c) return "";
    const total = massOf(c as any); if (!total) return "";
    return elements.filter(e => c[e]).map(e => `${e}, ${((massOf({ [e]: c[e] } as any) ?? 0) / total * 100).toFixed(2)}`).join("; ");
}

// Massen-Interpreter: gemessene m/z gegen alle Ionen der Liste, sortiert nach |Δ ppm|
export interface IonMatch { ion: string; formula: string; mz: number; ppm: number }
export function matchIons(formula: string, found: number, ions: string[]): IonMatch[] {
    const out: IonMatch[] = [];
    for (const ion of ions) {
        const r = ionOf(formula, ion);
        if (r) out.push({ ion, formula: r.formula, mz: r.mz, ppm: (found - r.mz) / r.mz * 1e6 });
    }
    return out.sort((a, b) => Math.abs(a.ppm) - Math.abs(b.ppm));
}
const TOL_KEY = "chemable-ms-tolerance";
export const msTolerance = () => { const v = parseFloat(localStorage.getItem(TOL_KEY) ?? ""); return v > 0 ? v : 5; };
export const setMsTolerance = (v: number) => localStorage.setItem(TOL_KEY, String(v));
