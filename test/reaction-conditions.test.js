// Typische Bedingungen zu einer benannten Reaktion (Text am Pfeil in "Suggest precursors")
const test = require("node:test"), assert = require("node:assert");
const { conditionsFor } = require("../dist/chemistry/reaction-conditions.js");
const yaml = require("js-yaml"), fs = require("node:fs"), path = require("node:path");

const list = yaml.load(fs.readFileSync(path.join(__dirname, "..", "data", "reaction-conditions.yaml"), "utf8"),
                       { schema: yaml.CORE_SCHEMA });
const top = name => conditionsFor([name]).top;

test("die Liste selbst ist in Ordnung", () => {
    assert.ok(list.length > 50, `nur ${list.length} Einträge`);
    for (const e of list) {
        assert.ok(e.match, JSON.stringify(e));
        assert.ok(typeof e.top === "string" && typeof e.bottom === "string", `top/bottom fehlen: ${JSON.stringify(e.match)}`);
        for (const part of Array.isArray(e.match) ? e.match : [e.match]) {
            assert.strictEqual(String(part), String(part).toLowerCase(), `match klein schreiben: ${part}`);
        }
    }
});

test("die bekannten Reaktionen bekommen ihre Bedingungen", () => {
    assert.match(top("Suzuki coupling with boronic acids"), /Pd\(PPh3\)4/);
    assert.match(top("Reduction of ketone to secondary alcohol"), /NaBH4/);
    assert.match(top("Acyl chloride with primary amine to amide (Schotten-Baumann)"), /Et3N/);
    assert.match(top("Williamson ether"), /NaH/);
    assert.strictEqual(conditionsFor(["Reduction of ketone to secondary alcohol"]).from, "list");
});

test("Schützen und Entschützen werden nicht verwechselt", () => {
    // "protection" steckt in "deprotection": ohne die Verneinung bekäme die Abspaltung Boc2O
    assert.match(top("Boc amine deprotection"), /TFA/);
    assert.match(top("Boc amine protection with Boc anhydride"), /Boc2O|Et3N/);
    assert.match(top("TBS deprotection"), /TBAF/);
    assert.match(top("My TBS protection"), /TBSCl/);
    assert.match(top("Alcohol deprotection from silyl ethers"), /TBAF/);
    // dasselbe bei Hydrierung und Dehydrierung
    assert.match(top("Arene hydrogenation"), /H2 \(1 atm\)/);
    assert.match(top("Oxidation or Dehydrogenation of Alcohols to Aldehydes and Ketones"), /Dess-Martin/);
});

test("eine eigene Reaktionsvorlage geht vor", () => {
    const own = [{ name: "Suzuki", top: "my Pd source", bottom: "my solvent" }];
    const c = conditionsFor(["Suzuki coupling with boronic acids"], own);
    assert.deepStrictEqual([c.top, c.bottom, c.from], ["my Pd source", "my solvent", "template"]);
    // aber nur bei passendem Namen
    assert.strictEqual(conditionsFor(["Wittig"], own).from, "list");
});

test("was niemand kennt, bleibt leer", () => {
    assert.deepStrictEqual(conditionsFor(["Zork rearrangement"]), { top: "", bottom: "", from: "" });
    assert.deepStrictEqual(conditionsFor([]), { top: "", bottom: "", from: "" });
});
