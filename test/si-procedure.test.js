// SI-Durchführung: aus Stichpunkten werden Sätze, Platzhalter werden mit den Mengen der Tabelle gefüllt
const test = require("node:test"), assert = require("node:assert");
const store = new Map();
globalThis.localStorage ??= {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
};
const { expandPhrases, hasPhrase, DEFAULT_PHRASES } = require("../dist/analytics/si-phrases.js");
const { procedureText, computeTable, emptyTable, newRow } = require("../dist/io/tables.js");

const plain = s => s.replace(/\u00a0/g, " ").replace(/\u2011/g, "-");

// Eine kleine Ansatztabelle: 1 mmol Edukt, 20.8 mg Produkt (M = 368.6)
function table(si, mass = 20.8) {
    const t = emptyTable("test");
    const sm = { ...newRow("reactant", "26"), driver: "n", n: 0.1 };
    const p = { ...newRow("product", "27"), ...(mass == null ? {} : { mActual: mass }) };
    t.rows = [sm, p];
    t.reference = sm.id;
    t.si = si;
    const M = { "26": 350.5, "27": 368.6 };
    const res = computeTable(t, n => ({ M: M[n] ?? null, source: "manual" }));
    return { t, res };
}

test("Noahs Stichpunkte werden zum SI-Satz", () => {
    const out = expandPhrases("MgSO4 /br column(10:1)");
    assert.match(out, /dried over MgSO4, filtered, and all volatiles were removed under reduced pressure\./);
    assert.match(out, /washed with brine\./);
    assert.match(out, /flash column chromatography \(SiO2, 10:1\), yielding \{P\} \(\{P\.m\} mg, \{P\.n\} mmol, \{P\.yield\} %\) as a \{appearance\}\./);
    // Die Reihenfolge ist seine: erst trocknen, dann brine, dann Säule
    assert.ok(out.indexOf("MgSO4") < out.indexOf("brine"), out);
});

test("freier Text bleibt, wie er ist", () => {
    const prose = "The flask was charged with the acid and cooled in an ice bath.";
    assert.strictEqual(expandPhrases(prose), prose);
    assert.strictEqual(hasPhrase(prose), false);
    assert.strictEqual(expandPhrases(""), "");
});

test("Argumente: Minus bleibt, Klammern fallen weg, leeres Argument wird zur Lücke", () => {
    assert.match(expandPhrases("cool -78 °C"), /cooled to -78 °C\./);
    assert.match(expandPhrases("extract (EtOAc, 3 × 10 mL)"), /extracted with EtOAc, 3 × 10 mL\./);
    assert.match(expandPhrases("column"), /\(SiO2, ___\)/);
    // [ … ] fällt weg, wenn nichts dasteht
    assert.match(expandPhrases("reflux"), /heated to reflux\./);
    assert.match(expandPhrases("reflux 2 h"), /heated to reflux for 2 h\./);
});

test("Text vor dem ersten Baustein bleibt als Satz stehen", () => {
    const out = expandPhrases("The mixture was poured onto ice, brine");
    assert.match(out, /^The mixture was poured onto ice\. The combined organic phases were washed with brine\.$/);
});

test("die Platzhalter werden danach mit den Mengen gefüllt", () => {
    const { t, res } = table("column 10:1");
    const out = plain(procedureText(t, res, false, { text: expandPhrases(t.si), extra: { appearance: "colourless oil" } }));
    assert.match(out, /yielding 27 \(20.8 mg, 0.056 mmol, 56.4 %\) as a colourless oil\./, out);
});

test("ohne Aussehen und ohne Auswaage bleiben Lücken stehen", () => {
    const { t, res } = table("crude", null);
    const out = plain(procedureText(t, res, false, { text: expandPhrases(t.si), extra: { appearance: "" } }));
    assert.match(out, /without further purification, yielding 27 \(___ mg, ___ mmol, ___ %\) as a ___\./, out);
});

test("Summenformeln im Satz werden tiefgestellt, Nummern nicht", () => {
    const { t, res } = table("MgSO4, column 10:1");
    const out = plain(procedureText(t, res, false, { text: expandPhrases(t.si), extra: { appearance: "" } }));
    assert.match(out, /dried over MgSO₄/, out);
    assert.match(out, /\(SiO₂, 10:1\)/, out);
    assert.match(out, /yielding 27 \(/, "Verbindungsnummern bleiben stehen");
    const { t: t2, res: r2 } = table("");
    t2.notes = "Following GP1, 27 was made in CH2Cl2 at 0 °C.";
    const o2 = plain(procedureText(t2, r2));
    assert.match(o2, /Following GP1, 27 was made in CH₂Cl₂/, o2);
});

test("die Standardbausteine sind in Ordnung", () => {
    for (const p of DEFAULT_PHRASES) {
        assert.ok(p.key && p.text, JSON.stringify(p));
        assert.match(p.text, /\.$/, `${p.key}: der Baustein ist kein Satz`);
        assert.ok(!/\{(?!arg|eluent|yield|P|SM|appearance)/.test(p.text), `${p.key}: unbekannter Platzhalter`);
    }
    const keys = DEFAULT_PHRASES.map(p => p.key.toLowerCase());
    assert.strictEqual(new Set(keys).size, keys.length, "doppelte Schlüssel");
});
