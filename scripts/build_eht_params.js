// scripts/build_eht_params.js
// Erzeugt src/chemistry/eht/params.ts aus der Parametertabelle von YAeHMOP (liegt RDKit bei).
// Aufruf: node scripts/build_eht_params.js .venv/lib/python3.13/site-packages/rdkit/Data/eht_parms.dat
const fs = require("fs");
const path = require("path");

// Valenzelektronen, die in der Tabelle nicht zu ihren Orbitalen passen: Zn und Cd zählen dort die d-Elektronen mit,
// haben aber keine d-Funktionen; bei Th und U steht 0.
const NEL = { Zn: 2, Cd: 2, Th: 4, U: 6 };
const L = { s: 0, p: 1, d: 2, f: 3 };

// Die Koeffizienten einiger d-Schalen (Ni, Mo, Pd, Ta, Au …) sind in der Tabelle nicht normiert; YAeHMOP holt das beim
// Einlesen nach, hier geschieht es einmalig.
const fact = n => n < 2 ? 1 : n * fact(n - 1);
const sto = (n, z) => Math.pow(2 * z, n + 0.5) / Math.sqrt(fact(2 * n));
function normalized(n, zeta) {
    let s = 0;
    for (const [a, c] of zeta) for (const [b, d] of zeta) s += c * d * sto(n, a) * sto(n, b) * fact(2 * n) / Math.pow(a + b, 2 * n + 1);
    return zeta.map(([z, c]) => [z, +(c / Math.sqrt(s)).toFixed(6)]);
}

const el = {};
for (const line of fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith(";")) continue;
    const t = line.trim().split(/\s+/);
    if (t.length < 11) continue;                                   // NO/d: unvollständige Zeile, ohnehin ohne Werte
    const sym = t[0][0] + t[0].slice(1).toLowerCase();
    const [z, nel, nzeta, n] = t.slice(1, 5).map(Number), l = L[t[5]];
    const [ip, e1, e2, c1, c2] = t.slice(6, 11).map(Number);
    const e = el[sym] ??= { z, nel: NEL[sym] ?? nel, shells: [], bad: false };
    if (!ip && !e1) continue;                                      // Schale ohne Parameter (z. B. Al 3d)
    if (!ip || !e1) { e.bad = true; continue; }                    // halb ausgefüllt (Hf, Gd …): Element nicht rechenbar
    if (e.shells.some(s => s[0] === n && s[1] === l)) continue;    // Th 5f steht doppelt
    e.shells.push([n, l, ip, nzeta === 2 ? normalized(n, [[e1, c1], [e2, c2]]) : [[e1, 1]]]);
}
const rows = Object.entries(el)
    .filter(([, e]) => !e.bad && e.shells.some(s => s[1] === 0))
    .sort((a, b) => a[1].z - b[1].z)
    .map(([s, e]) => `    ${s}: { z: ${e.z}, nel: ${e.nel}, shells: ${JSON.stringify(e.shells)} },`);

fs.writeFileSync(path.join(__dirname, "../src/chemistry/eht/params.ts"), `// src/chemistry/eht/params.ts
// Erzeugt von scripts/build_eht_params.js – nicht von Hand ändern.
// Extended-Hückel-Parameter aus YAeHMOP (Greg Landrum, BSD-2-Clause, siehe THIRD-PARTY-NOTICES.md).
// Schale: [n, l, H_ii in eV, [[Exponent, Koeffizient], …]]. Fehlt ein Element, gibt es dafür keine Parameter.
export type Shell = [n: number, l: number, hii: number, zeta: [number, number][]];
export interface EhtElement { z: number; nel: number; shells: Shell[] }

export const EHT_PARAMS: Record<string, EhtElement> = {
${rows.join("\n")}
};
`);
console.log(rows.length, "elements");
