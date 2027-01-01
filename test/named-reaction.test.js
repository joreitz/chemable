// "Name reaction": Graphabgleich der gezeichneten Reaktion (reaction_name.py); ohne .venv mit RDKit übersprungen
const test = require("node:test"), assert = require("node:assert");
const { spawnSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const yaml = require("js-yaml");

const root = path.join(__dirname, "..");
const py = [path.join(root, ".venv/bin/python"), path.join(root, ".venv/Scripts/python.exe")].find(p => fs.existsSync(p));
const load = f => yaml.load(fs.readFileSync(path.join(root, "data", f), "utf8"), { schema: yaml.CORE_SCHEMA });

function ask(molecules, extra = []) {
    const file = path.join(os.tmpdir(), `chemable-test-rxn-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({ templates: [...load("named-reactions.yaml"), ...extra], groups: load("functional-groups.yaml"), molecules }));
    try {
        const r = spawnSync(py, [path.join(root, "engine_3d.py"), file, "rxn"], { encoding: "utf8" });
        assert.strictEqual(r.status, 0, r.stderr);
        return JSON.parse(r.stdout.trim().split("\n").pop());
    } finally { fs.unlinkSync(file); }
}
const names = res => res.hits.map(h => h.name).join(" | ");

test("the database parses and every entry has a name and a pattern", () => {
    const db = load("named-reactions.yaml"), groups = load("functional-groups.yaml");
    assert.ok(db.length > 500, `only ${db.length} reactions`);
    assert.ok(groups.length > 100, `only ${groups.length} groups`);
    for (const e of db) {
        assert.ok(e.name && e.smirks, `incomplete entry: ${JSON.stringify(e)}`);
        assert.ok(e.smirks.includes(">>"), `not a reaction: ${e.name}`);
        assert.ok(!/[{}_]/.test(e.name), `unreadable name: ${e.name}`);
    }
});

test("two educts: Suzuki coupling, with the changed bonds", { skip: !py && "no .venv" }, () => {
    const res = ask([
        { id: "A", role: "reactant", smiles: "COc1ccc(Br)cc1" },
        { id: "B", role: "reagent", smiles: "OB(O)c1ccccc1" },
        { id: "P", role: "product", smiles: "COc1ccc(-c2ccccc2)cc1" },
    ]);
    assert.ok(/Suzuki/.test(names(res)), `expected Suzuki, got: ${names(res)}`);
    assert.ok(res.scanned > 500, `only ${res.scanned} patterns checked`);
    const hit = res.hits.find(h => /Suzuki/.test(h.name));
    assert.strictEqual(hit.formed.length, 1, "the new C-C bond is missing");
    assert.strictEqual(hit.product.core.length, 2, "the core in the product should be the two joined carbons");
    assert.strictEqual(hit.used.length, 2, "both educts should be used");
    assert.deepStrictEqual(hit.broken.map(b => b.id).sort(), ["A", "B"], "C-Br and C-B should break");
    assert.ok(hit.stereo, "nothing stereogenic here, so the stereo flag should hold");
});

test("one educt: ketone to secondary alcohol", { skip: !py && "no .venv" }, () => {
    const res = ask([
        { id: "A", role: "reactant", smiles: "CC(=O)c1ccccc1" },
        { id: "P", role: "product", smiles: "CC(O)c1ccccc1" },
    ]);
    assert.ok(/Reduction of ketone/.test(names(res)), `expected the reduction, got: ${names(res)}`);
    const hit = res.hits.find(h => /Reduction of ketone/.test(h.name));
    assert.strictEqual(hit.used.length, 1);
    assert.strictEqual(hit.order.length, 1, "C=O becomes C-O, so one bond changes order");
});

test("cycloaddition: two new bonds", { skip: !py && "no .venv" }, () => {
    const res = ask([
        { id: "A", role: "reactant", smiles: "C=CC=C" },
        { id: "B", role: "reactant", smiles: "C=CC(=O)OC" },
        { id: "P", role: "product", smiles: "COC(=O)C1CCC=CC1" },
    ]);
    assert.ok(/Diels-Alder/.test(names(res)), `expected Diels-Alder, got: ${names(res)}`);
    assert.strictEqual(res.hits.find(h => /Diels-Alder/.test(h.name)).formed.length, 2);
});

test("the rest of the molecule rides along", { skip: !py && "no .venv" }, () => {
    const res = ask([
        { id: "A", role: "reactant", smiles: "CCOC(=O)c1ccc(Br)cc1OCC1CC1" },
        { id: "B", role: "reagent", smiles: "OB(O)c1ccc(C(F)(F)F)cc1" },
        { id: "P", role: "product", smiles: "CCOC(=O)c1ccc(-c2ccc(C(F)(F)F)cc2)cc1OCC1CC1" },
    ]);
    assert.ok(/Suzuki/.test(names(res)), `expected Suzuki on the bigger substrate, got: ${names(res)}`);
    // Ester, Ether und Cyclopropan gehören nicht zum Muster: der Kern bleibt klein
    assert.strictEqual(res.hits.find(h => /Suzuki/.test(h.name)).product.core.length, 2);
});

test("nothing fits: no name, but the functional groups", { skip: !py && "no .venv" }, () => {
    const res = ask([
        { id: "A", role: "reactant", smiles: "OCc1ccccc1" },
        { id: "P", role: "product", smiles: "COc1ccc(-c2ccccc2)cc1" },
    ]);
    assert.strictEqual(res.hits.length, 0, `should not name this: ${names(res)}`);
    assert.ok(res.changed.lost.length + res.changed.gained.length > 0, "at least the groups should differ");
});

test("a reaction of your own is found and marked", { skip: !py && "no .venv" }, () => {
    const mine = [{ name: "My TBS protection", own: true,
                    smirks: "[O;H1;D1;+0:1]-[#6:2]>>C[Si](C)(C(C)(C)C)-[O;H0;D2;+0:1]-[#6:2]" }];
    const res = ask([
        { id: "A", role: "reactant", smiles: "CC(C)O" },
        { id: "P", role: "product", smiles: "CC(C)O[Si](C)(C)C(C)(C)C" },
    ], mine);
    const hit = res.hits.find(h => h.name === "My TBS protection");
    assert.ok(hit, `own reaction not found: ${names(res)}`);
    assert.strictEqual(hit.own, true);
    // und die mitgelieferten sind nicht als eigene markiert
    assert.ok(res.hits.every(h => h.name === "My TBS protection" || h.own === false), names(res));
});
