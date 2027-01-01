// Extended Hückel gegen Referenzwerte aus RDKit/YAeHMOP (scripts/eht_reference.py) und einfache Grundsätze
const test = require("node:test");
const assert = require("node:assert/strict");
const { runEht, overlapMatrix, buildBasis, occupy, BOHR } = require("../dist/chemistry/eht/index.js");
const { axialOverlap } = require("../dist/chemistry/eht/overlap.js");
const { moGrid, moCube } = require("../dist/chemistry/eht/cube.js");
const { geometryFromXyz } = require("../dist/chemistry/eht/geometry.js");
const refs = require("./eht-reference.json");

const ref = name => refs.find(r => r.name === name);
const run = (r, o = {}) => runEht({ atoms: r.atoms, charge: r.charge, ...o });
const types = (res, ...idx) => idx.map(i => res.mos[i].type);

// YAeHMOP zählt bei Zn und Cd d-Elektronen ohne d-Orbitale; diese Elemente sind deshalb nicht in der Referenz
for (const r of refs) test(`energies: ${r.name}`, () => {
    const res = run(r);
    assert.equal(res.mos.length, r.energies.length);
    assert.equal(res.electrons, r.electrons);
    res.mos.forEach((m, i) => assert.ok(Math.abs(m.energy - r.energies[i]) < (m.occ ? 0.001 : 0.04), `${m.label}: ${m.energy} / ${r.energies[i]}`));
});

test("overlap: 1s-1s and 2pπ-2pπ closed formulas", () => {
    const x = 1.7, e = Math.exp(-x);
    assert.ok(Math.abs(axialOverlap(1, 0, 1, 1, 0, 1, x)[0] - e * (1 + x + x * x / 3)) < 1e-10);
    const [sigma, pi] = axialOverlap(2, 1, 1, 2, 1, 1, x);
    assert.ok(Math.abs(pi - e * (1 + x + 0.4 * x * x + x ** 3 / 15)) < 1e-10);
    assert.ok(Math.abs(sigma - e * (1 + x + 0.2 * x * x - 2 / 15 * x ** 3 - x ** 4 / 15)) < 1e-10);
});

test("energies do not depend on the orientation (s, p, d, f)", () => {
    const a = 0.7, b = 1.9, [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
    const turn = p => { const y = p.y * ca - p.z * sa, z = p.y * sa + p.z * ca; return { el: p.el, x: p.x * cb + z * sb, y, z: -p.x * sb + z * cb }; };
    for (const n of ["ferrocene", "CeF4 (f shell)"]) {
        const r = ref(n), e1 = run(r).mos, e2 = run({ ...r, atoms: r.atoms.map(turn) }).mos;
        e1.forEach((m, i) => assert.ok(Math.abs(m.energy - e2[i].energy) < 1e-7));
    }
});

test("orbitals are normalized, also after aligning degenerate ones, and on the grid", () => {
    const r = ref("benzene"), res = run(r), S = overlapMatrix(r.atoms, buildBasis(r.atoms));
    const dot = (p, q) => p.reduce((s, x, i) => s + x * q.reduce((t, y, j) => t + y * S.get(i, j), 0), 0);
    for (const i of [res.homo - 1, res.homo, res.lumo]) assert.ok(Math.abs(dot(res.mos[i].c, res.mos[i].c) - 1) < 1e-8);
    assert.ok(Math.abs(dot(res.mos[res.homo].c, res.mos[res.homo - 1].c)) < 1e-8);
    const g = moGrid(res, res.homo);
    const total = g.data.reduce((s, v) => s + v * v, 0) * g.step ** 3;
    assert.ok(Math.abs(total - 1) < 0.01, `∫ψ² = ${total}`);
});

test("benzene: textbook e1g pair", () => {
    const res = run(ref("benzene"));
    assert.deepEqual(types(res, res.homo - 1, res.homo, res.lumo, res.lumo + 1), ["π", "π", "π*", "π*"]);
    const shares = i => res.mos[i].parts.map(p => Math.round(p.share * 100));
    assert.deepEqual([shares(res.homo - 1), shares(res.homo)].sort((a, b) => a[0] - b[0]), [[25, 25, 25, 25], [33, 33, 8, 8]]);
});

test("orbital types", () => {
    const at = (n, ...d) => { const r = run(ref(n)); return types(r, ...d.map(k => r.homo + k)); };
    assert.deepEqual(at("formaldehyde", 0, 1), ["n", "π*"]);
    assert.deepEqual(at("water", 0, 1), ["n", "σ*"]);
    assert.deepEqual(at("trimethylphosphine", 0), ["n"]);
    assert.deepEqual(at("trimethylborane", 0, 1), ["σ", "p"]);
    assert.deepEqual(at("Cr(CO)6", -2, -1, 0, 1), ["d", "d", "d", "π*"]);
});

test("occupation: Hund's rule, radicals, given spin", () => {
    const o2 = runEht({ atoms: [{ el: "O", x: 0, y: 0, z: 0 }, { el: "O", x: 0, y: 0, z: 1.21 }], charge: 0 });
    assert.equal(o2.unpaired, 2);
    assert.deepEqual(o2.mos.filter(m => m.occ === 1).map(m => [m.label, m.type]), [["SOMO 1", "π*"], ["SOMO 2", "π*"]]);
    const plus = run(ref("water"), { charge: 1 });
    assert.equal(plus.mos[plus.homo].label, "SOMO");
    assert.deepEqual(occupy([-3, -2, -1, 0], 4, null).occ, [2, 2, 0, 0]);
    assert.deepEqual(occupy([-3, -2, -1, 0], 4, 2).occ, [2, 1, 1, 0]);
    assert.throws(() => occupy([-3, -2, -1, 0], 4, 1), /do not fit/);
});

test("clear errors instead of numbers", () => {
    const at = (el, x) => ({ el, x, y: 0, z: 0 });
    assert.throws(() => runEht({ atoms: [at("Ag", 0), at("Cl", 2.3)], charge: 0 }), /No EHT parameters for Ag/);
    assert.throws(() => runEht({ atoms: [at("H", 0), at("H", 0.1)], charge: 0 }), /on top of each other/);
    assert.throws(() => runEht({ atoms: [at("H", 0)], charge: 1 }), /No valence electrons/);
    assert.throws(() => geometryFromXyz("hello\nx", "bad.xyz"), /Not an XYZ file/);
    assert.throws(() => geometryFromXyz("2\n\nC 0 0 0\n", "short.xyz"), /line 4/);
});

test("zinc: two valence electrons, not twelve", () => {
    const zn = runEht({ atoms: [{ el: "Zn", x: 0, y: 0, z: 0 }, { el: "Cl", x: 0, y: 0, z: 2.1 }, { el: "Cl", x: 0, y: 0, z: -2.1 }], charge: 0 });
    assert.equal(zn.electrons, 16);
    assert.ok(zn.mos[zn.homo].energy < -10);
});

test("cube text: header, atoms and number of values", () => {
    const res = run(ref("water")), L = moCube(res, res.homo).trimEnd().split("\n");
    const num = s => s.trim().split(/\s+/).map(Number);
    assert.equal(num(L[2])[0], 3);
    const [nx, ny, nz] = [3, 4, 5].map(i => num(L[i])[0]);
    assert.deepEqual(num(L[6]).slice(0, 2), [8, 0]);
    assert.ok(Math.abs(num(L[6])[2] - res.atoms[0].x / BOHR) < 1e-5);
    assert.equal(L.slice(9).reduce((s, l) => s + num(l).length, 0), nx * ny * nz);
});
