// Namen: überzählige Bindungen ergeben keinen Namen, zulässige Sonderfälle schon
const test = require("node:test"), assert = require("node:assert");
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { nameStructure } = require("../dist/chemistry/iupac/index.js");

// Zentralatom mit Nachbarn [Element, Bindungstyp] im Kreis
function star(el, charge, subs) {
    const atoms = [{ id: 1, element: el, x: 0, y: 0, charge }], bonds = [];
    subs.forEach(([e, type], i) => {
        const w = i * 2 * Math.PI / subs.length;
        atoms.push({ id: i + 2, element: e, x: 50 * Math.cos(w), y: 50 * Math.sin(w) });
        bonds.push({ id1: 1, id2: i + 2, type });
    });
    return nameStructure(atoms, bonds);
}
const me = n => Array.from({ length: n }, () => ["C", 1]);

test("no name for atoms with too many bonds", () => {
    for (const [el, n] of [["C", 5], ["C", 82], ["N", 4], ["O", 3]]) {
        const r = star(el, 0, me(n));
        assert.strictEqual(r.name, null, `${el} with ${n} bonds`);
        assert.match(r.reason, /too many bonds/);
    }
    assert.strictEqual(star("C", 0, [["O", 2], ["O", 2], ["C", 1]]).name, null);
});

test("valid centres keep their names", () => {
    assert.strictEqual(star("C", 0, me(4)).name, "2,2-dimethylpropane");
    assert.strictEqual(star("N", 0, me(3)).name, "N,N-dimethylmethanamine");
    assert.strictEqual(star("N", 0, [["C", 1], ["O", 2], ["O", 2]]).name, "nitromethane");
    assert.strictEqual(star("S", 0, [["C", 1], ["C", 1], ["O", 2], ["O", 2]]).name, "(methanesulfonyl)methane");
});

test("bonds to metals do not count as overfull", () => {
    const atoms = [{ id: 1, element: "Pt", x: 0, y: 0 }, { id: 2, element: "Pt", x: 100, y: 0 }, { id: 3, element: "Cl", x: 50, y: 40 }, { id: 4, element: "Cl", x: 50, y: -40 }];
    const bonds = [[1, 3], [2, 3], [1, 4], [2, 4]].map(([id1, id2]) => ({ id1, id2, type: 1 }));
    assert.doesNotMatch(nameStructure(atoms, bonds).reason ?? "", /too many bonds/);
});
