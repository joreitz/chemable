// Beschriftungen für die Engine ausschreiben: OTBS, OMe, I … werden echte Atome im SMILES
const test = require("node:test"), assert = require("node:assert");
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { expandForEngine, placeholderMessage, lostWarning } = require("../dist/chemistry/label-expand.js");
const { generateSmiles } = require("../dist/smiles.js");

// Kette C-C mit einem beschrifteten Ende: [{element, label}]
function mol(spec) {
    const atoms = spec.map((s, i) => ({ id: i + 1, element: s.el, x: i * 30, y: 0, ...(s.label ? { customLabel: s.label } : {}) }));
    const bonds = atoms.slice(1).map((a, i) => ({ id1: atoms[i].id, id2: a.id, type: 1 }));
    return { atoms, bonds };
}
const smilesOf = spec => {
    const { atoms, bonds } = mol(spec);
    const ex = expandForEngine(atoms, bonds);
    return { smiles: generateSmiles(ex.atoms, ex.bonds), ex };
};

test("OTBS wird zum Silylether, nicht zum Alkohol", () => {
    const { smiles, ex } = smilesOf([{ el: "C" }, { el: "C" }, { el: "O", label: "OTBS" }]);
    assert.match(smiles, /\[Si\]/, smiles);
    assert.strictEqual(ex.placeholders.length, 0);
    assert.strictEqual(ex.lost.length, 0);
    assert.strictEqual(ex.phantom.size, 7, "Si + 2 Me + C(CH3)3 sind sieben neue Atome");
});

test("ein Trägeratom mit der Beschriftung OMe wird O-CH3", () => {
    const { smiles, ex } = smilesOf([{ el: "C" }, { el: "R", label: "OMe" }]);
    assert.match(smiles, /^C(OC|COC|CO\(C\))|OC/, smiles);
    assert.ok(/O/.test(smiles) && !/\[R\]/.test(smiles), `R blieb stehen: ${smiles}`);
    assert.strictEqual(placeholderMessage(ex, "the target"), "");
});

test("eine Beschriftung, die nur ein Element meint, ersetzt das Element", () => {
    const { smiles, ex } = smilesOf([{ el: "C" }, { el: "C", label: "I" }]);
    assert.match(smiles, /I/, smiles);
    assert.strictEqual(ex.phantom.size, 0);
});

test("ein echter Platzhalter bleibt einer und wird gemeldet", () => {
    const { ex } = smilesOf([{ el: "C" }, { el: "R" }]);
    assert.deepStrictEqual(ex.placeholders, ["R"]);
    assert.match(placeholderMessage(ex, "the target"), /placeholder without a structure/);
});

test("eine unbekannte Beschriftung auf einem echten Atom wird gemeldet, nicht verschluckt", () => {
    const { smiles, ex } = smilesOf([{ el: "C" }, { el: "C", label: "Zork" }]);
    assert.deepStrictEqual(ex.placeholders, [], "auf einem C ist es kein Platzhalter");
    assert.deepStrictEqual(ex.lost, ["Zork"]);
    assert.match(lostWarning(ex), /read as the plain atom underneath/);
    assert.strictEqual(smiles, "CC");
});

test("die Zeichnung bleibt unangetastet", () => {
    const { atoms, bonds } = mol([{ el: "C" }, { el: "O", label: "OMe" }]);
    const before = JSON.stringify({ atoms, bonds });
    expandForEngine(atoms, bonds);
    assert.strictEqual(JSON.stringify({ atoms, bonds }), before);
});

test("Boc, Ts und CO2Et kommen vollständig an", () => {
    for (const [label, re] of [["Boc", /C\(=O\)OC\(C\)\(C\)C|OC\(C\)\(C\)C/], ["Ts", /S\(=O\)\(=O\)/], ["CO2Et", /C\(=O\)OCC|OCC/]]) {
        const { smiles } = smilesOf([{ el: "C" }, { el: "C", label }]);
        assert.match(smiles, re, `${label}: ${smiles}`);
    }
});

test("die umgedrehte Schreibweise zählt auch (TBSO = OTBS)", () => {
    const { smiles, ex } = smilesOf([{ el: "C" }, { el: "O", label: "TBSO" }]);
    assert.match(smiles, /\[Si\]/, smiles);
    assert.deepStrictEqual(ex.lost, []);
    const m = smilesOf([{ el: "C" }, { el: "O", label: "MeO" }]);
    assert.match(m.smiles, /OC|CO/, m.smiles);
    assert.deepStrictEqual(m.ex.lost, []);
});
