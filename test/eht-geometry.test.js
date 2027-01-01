// Zeichnung -> 3D-Geometrie (engine_3d.py). Braucht Python mit RDKit, sonst übersprungen.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
process.resourcesPath ??= "";
const { geometryFromDrawing } = require("../dist/chemistry/eht/geometry.js");
const skip = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", "import rdkit"]).status !== 0 && "RDKit missing";

const A = (id, element, x, y, o = {}) => ({ id, element, x: x * 50, y: -y * 50, ...o });
const B = (id1, id2, type = 1) => ({ id1, id2, type });
const formula = g => { const n = {}; g.atoms.forEach(a => { n[a.el] = (n[a.el] ?? 0) + 1; }); return n; };
const opts = { skip, concurrency: true };

test("wedge and hash give opposite enantiomers", opts, async () => {
    const side = async type => {
        const g = await geometryFromDrawing([A(1, "C", 0, 0), A(2, "N", 0, 1), A(3, "C", .87, -.5), A(4, "F", -.87, -.5)], [B(1, 2, type), B(1, 3), B(1, 4)]);
        const [a, b, c] = [1, 2, 3].map(i => ["x", "y", "z"].map(k => g.atoms[i][k] - g.atoms[0][k]));
        return Math.sign(a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]));
    };
    assert.deepEqual(await Promise.all([side(5), side(6)]), [-1, 1]);
});

test("E and Z stay as drawn", opts, async () => {
    const d = async y => {
        const g = await geometryFromDrawing([A(1, "C", -1.3, .5), A(2, "C", -.5, 0), A(3, "C", .5, 0), A(4, "C", 1.3, y)], [B(1, 2), B(2, 3, 2), B(3, 4)]);
        return Math.hypot(...["x", "y", "z"].map(k => g.atoms[0][k] - g.atoms[3][k]));
    };
    const [e, z] = await Promise.all([d(-.5), d(.5)]);
    assert.ok(e > 3.7 && z < 3.4, `${e} ${z}`);
});

test("labels, charges, radicals and carbenes", opts, async () => {
    const [ome, cation, radical, carbene] = await Promise.all([
        geometryFromDrawing([A(1, "C", 0, 0), A(2, "C", 1, 0, { customLabel: "OMe" })], [B(1, 2)]),
        geometryFromDrawing([A(1, "N", 0, 0, { charge: 1 })], []),
        geometryFromDrawing([A(1, "C", 0, 0, { radical: true })], []),
        geometryFromDrawing([A(1, "C", 0, 0, { lonePairs: [0] })], []),
    ]);
    assert.deepEqual(formula(ome), { C: 2, O: 1, H: 6 });
    assert.deepEqual(formula(cation), { N: 1, H: 4 });
    assert.deepEqual(formula(radical), { C: 1, H: 3 });
    assert.deepEqual(formula(carbene), { C: 1, H: 2 });
});

test("refused instead of guessed: metals, unknown labels", async () => {
    await assert.rejects(geometryFromDrawing([A(1, "Pd", 0, 0), A(2, "Cl", 1, 0)], [B(1, 2)]), /XYZ file/);
    await assert.rejects(geometryFromDrawing([A(1, "C", 0, 0), A(2, "C", 1, 0, { customLabel: "Xyz9" })], [B(1, 2)]), /label "Xyz9"/);
});
