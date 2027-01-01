// "Suggest precursors": Rückschnitt des Zielmoleküls (retro_suggest.py); ohne .venv mit RDKit übersprungen
const test = require("node:test"), assert = require("node:assert");
const { spawnSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const yaml = require("js-yaml");

const root = path.join(__dirname, "..");
const py = [path.join(root, ".venv/bin/python"), path.join(root, ".venv/Scripts/python.exe")].find(p => fs.existsSync(p));
const load = f => yaml.load(fs.readFileSync(path.join(root, "data", f), "utf8"), { schema: yaml.CORE_SCHEMA });

function ask(smiles, limit = 10, extra = []) {
    const file = path.join(os.tmpdir(), `chemable-test-retro-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify({
        templates: [...load("named-reactions.yaml"), ...extra], groups: load("functional-groups.yaml"),
        target: { id: "T", smiles }, limit,
    }));
    try {
        const r = spawnSync(py, [path.join(root, "engine_3d.py"), file, "retro"], { encoding: "utf8" });
        assert.strictEqual(r.status, 0, r.stderr);
        return JSON.parse(r.stdout.trim().split("\n").pop());
    } finally { fs.unlinkSync(file); }
}
const pairs = res => res.routes.map(r => r.parts.map(p => p.smiles).join(" + "));
const route = (res, re) => res.routes.find(r => r.names.some(n => re.test(n)));

test("a Suzuki disconnection of a biaryl, with the rests on the right halves", { skip: !py && "no .venv" }, () => {
    const res = ask("COc1ccc(-c2ccc(C(=O)NC3CC3)cc2)cc1");
    const hit = route(res, /^Suzuki$/);
    assert.ok(hit, `expected a Suzuki route, got: ${pairs(res).join(" / ")}`);
    // Die Boronsäure und das Bromid sind die beiden Partner, jeder mit seinem Rest
    assert.deepStrictEqual(hit.parts.map(p => p.smiles).sort(),
        ["COc1ccc(B(O)O)cc1", "O=C(NC1CC1)c1ccc(Br)cc1"]);
    assert.strictEqual(hit.cut.length, 1, "exactly the biaryl bond is cut");
    // Jedes Atom des Ziels landet in genau einer Hälfte
    assert.strictEqual(hit.parts.reduce((n, p) => n + p.atoms.length, 0), 20);
    assert.ok(hit.score >= 70, `the textbook route should score high, got ${hit.score}`);
});

test("an amide target falls apart into acid chloride and amine", { skip: !py && "no .venv" }, () => {
    const res = ask("CC(=O)Nc1ccccc1");
    assert.ok(pairs(res).includes("CC(=O)Cl + Nc1ccccc1"), `got: ${pairs(res).join(" / ")}`);
    assert.ok(pairs(res).includes("CC(=O)O + Nc1ccccc1"), `got: ${pairs(res).join(" / ")}`);
    // Das Chlorid steht ganz oben: mehrere Namen, einfache Reagenzien
    assert.match(res.routes[0].parts.map(p => p.smiles).join(" + "), /^CC\(=O\)Cl \+ Nc1ccccc1$/);
    assert.ok(res.routes[0].names.length > 1, "several named reactions should agree on that cut");
});

test("a benzyl ether suggests the Williamson first", { skip: !py && "no .venv" }, () => {
    const res = ask("c1ccc(COc2ccccc2)cc1");
    assert.match(res.routes[0].names.join(" "), /Williamson/, `got: ${res.routes[0].names.join(" ")}`);
    assert.deepStrictEqual(res.routes[0].parts.map(p => p.smiles).sort(), ["BrCc1ccccc1", "Oc1ccccc1"]);
});

test("every route is sorted, scored and self-consistent", { skip: !py && "no .venv" }, () => {
    const res = ask("CCOC(=O)c1ccc(-c2ccncc2)cc1");
    assert.ok(res.routes.length > 1, "expected several routes");
    assert.ok(res.scanned > 300, `only ${res.scanned} patterns checked`);
    for (let i = 1; i < res.routes.length; i++) {
        assert.ok(res.routes[i - 1].score >= res.routes[i].score, "routes must come back sorted by score");
    }
    const seen = new Set();
    for (const r of res.routes) {
        assert.ok(r.score >= 0 && r.score <= 100, `score out of range: ${r.score}`);
        assert.ok(r.names.length >= 1 && r.parts.length >= 2 && r.cut.length >= 1);
        // Keine Platzhalter, keine Abfrage-Bindungen in den Vorstufen
        for (const p of r.parts) assert.ok(!/[*~]/.test(p.smiles), `placeholder in a precursor: ${p.smiles}`);
        const key = r.parts.map(p => p.smiles).sort().join(" + ");
        assert.ok(!seen.has(key), `the same pair listed twice: ${key}`);
        seen.add(key);
    }
});

test("a structure that nothing builds from two pieces", { skip: !py && "no .venv" }, () => {
    const res = ask("C1CCCCC1");
    assert.strictEqual(res.routes.length, 0, `cyclohexane has no two-piece route: ${pairs(res).join(" / ")}`);
    assert.strictEqual(res.more, 0);
    assert.strictEqual(res.transforms.length, 0, "and no transformation either: it has no functional group");
});

// --- Umwandlungen: eine Vorstufe, eine funktionelle Gruppe ändert sich ---
const tpairs = res => res.transforms.map(r => r.parts.map(p => p.smiles).join(" + "));

test("isopropanol comes from acetone, and that beats the Grignard", { skip: !py && "no .venv" }, () => {
    const res = ask("CC(C)O");
    const red = res.transforms.find(r => r.names.some(n => /Reduction of ketone/.test(n)));
    assert.ok(red, `expected a ketone reduction, got: ${tpairs(res).join(" / ")}`);
    assert.deepStrictEqual(red.parts.map(p => p.smiles), ["CC(C)=O"]);
    assert.strictEqual(red.cut.length, 0, "a transformation cuts nothing");
    assert.ok(red.centre.length >= 3, "the carbonyl carbon and its neighbours are the centre");
    assert.strictEqual(res.transforms[0], red, "it should be the first transformation");
    // Noahs Punkt: über die Reduktion ist es einfacher als über das Grignard
    assert.ok(red.score > Math.max(...res.routes.map(r => r.score)),
              `the reduction should beat every disconnection: ${red.score} vs ${res.routes.map(r => r.score)}`);
});

test("no enols and no decorations as precursors", { skip: !py && "no .venv" }, () => {
    for (const smi of ["CC(C)O", "CCCC(O)CC=C", "CC(=O)Nc1ccccc1"]) {
        const res = ask(smi);
        for (const r of res.transforms) {
            const p = r.parts[0].smiles;
            assert.strictEqual(r.parts.length, 1, "a transformation has exactly one precursor");
            // Enol, gem-Diol, Halbaminal: Vorstufen, die es nicht gibt
            assert.ok(!/C=C\(O\)|C\(O\)\(O\)/.test(p), `unstable precursor for ${smi}: ${p}`);
            // "häng irgendwo eine Boronsäure/ein Bromid an" ist keine Umwandlung
            assert.ok(!r.names.some(n => /Deboronation|Dehalogenation/.test(n)), `noise pattern for ${smi}: ${r.names}`);
        }
    }
});

test("the same transformation at six places is one line, with the count", { skip: !py && "no .venv" }, () => {
    const res = ask("CC(O)CC(O)CC(O)C");
    const red = res.transforms.find(r => r.names.some(n => /Reduction of ketone/.test(n)));
    assert.ok(red, `expected a ketone reduction, got: ${tpairs(res).join(" / ")}`);
    assert.ok(red.sites >= 2, `three alcohols should give several places, got ${red.sites}`);
    const names = res.transforms.map(r => r.names.join("+"));
    assert.strictEqual(new Set(names).size, names.length, `a reaction listed twice: ${names.join(" / ")}`);
});

test("a reaction of your own counts and is marked", { skip: !py && "no .venv" }, () => {
    const mine = [{ name: "My TBS protection", own: true,
                    smirks: "[O;H1;D1;+0:1]-[#6:2]>>C[Si](C)(C(C)(C)C)-[O;H0;D2;+0:1]-[#6:2]" }];
    const res = ask("CC(C)O[Si](C)(C)C(C)(C)C", 10, mine);
    const hit = res.transforms.find(r => r.names.includes("My TBS protection"));
    assert.ok(hit, `own reaction not used: ${tpairs(res).join(" / ")}`);
    assert.strictEqual(hit.own, true, "and it should be marked as your own");
    assert.deepStrictEqual(hit.parts.map(p => p.smiles), ["CC(C)O"]);
});
