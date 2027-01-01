// Datenzeilen fürs SI: Kopplungen, Drehwert, geschützte Zeichen
const test = require("node:test"), assert = require("node:assert");
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { lineHtml, setLineStyle } = require("../dist/analytics/format.js");
const { BUILTIN_METHODS } = require("../dist/analytics/methods.js");
const { parseSiText } = require("../dist/analytics/parse-text.js");
const { protectUnits } = require("../dist/io/typography.js");

const line = (method, values, formula) => lineHtml(BUILTIN_METHODS.find(m => m.id === method), { id: "x", method, values, files: [], created: 0 }, { formula });
const plain = s => s.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " ").replace(/\u2011/g, "-");
const nmr = J => ({ freq: "400", solvent: "DMSO-d6", peaks: [["7.26", "dd", J, "1", "2"]] });

test("couplings: Hz once by default, after every value as a style", () => {
    setLineStyle({});
    assert.match(plain(line("nmr-1h", nmr("8.0, 2.0"))), /J = 8\.0, 2\.0 Hz, 1H/);
    setLineStyle({ hzEach: true });
    assert.match(plain(line("nmr-1h", nmr("8.0, 2.0"))), /J = 8\.0 Hz, 2\.0 Hz, 1H/);
    assert.match(plain(line("nmr-1h", nmr("8.0,2.0"))), /J = 8\.0 Hz, 2\.0 Hz, 1H/);
    assert.match(plain(line("nmr-1h", nmr("8.0 Hz, 2.0 Hz"))), /J = 8\.0 Hz, 2\.0 Hz, 1H/);
    assert.match(plain(line("nmr-1h", nmr("8.0"))), /J = 8\.0 Hz, 1H/);
    setLineStyle({ hzEach: true, decimal: "," });
    assert.match(plain(line("nmr-1h", nmr("8.0, 2.0"))), /J = 8,0 Hz; 2,0 Hz/);
    setLineStyle({});
});

test("couplings with nuclei always carry Hz", () => {
    assert.match(plain(line("nmr-1h", nmr("3J5,6E = 17.2, 2J6E,6Z = 1.8"))), /3J5,6E = 17\.2 Hz, 2J6E,6Z = 1\.8 Hz, 1H/);
});

test("lines with Hz after every value can be pasted again", () => {
    setLineStyle({ hzEach: true });
    const back = parseSiText(line("nmr-1h", nmr("8.0, 2.0")).replace(/<[^>]+>/g, ""));
    setLineStyle({});
    assert.strictEqual(back[0].values.peaks[0][2].replace(/\s*Hz/g, ""), "8.0, 2.0");
});

test("optical rotation leaves out c without a value", () => {
    assert.strictEqual(plain(line("rotation", { value: "+12.3", solvent: "CHCl3" })), "[α]D20 = +12.3 (CHCl3)");
    assert.strictEqual(plain(line("rotation", { value: "+12.3", conc: "1.0", solvent: "CHCl3" })), "[α]D20 = +12.3 (c 1.0, CHCl3)");
    assert.strictEqual(plain(line("rotation", { value: "+12.3", conc: "1.0" })), "[α]D20 = +12.3 (c 1.0)");
    assert.strictEqual(plain(line("rotation", { value: "+12.3" })), "[α]D20 = +12.3");
});

test("numbers and units, H-2 and DMSO-d6 do not break", () => {
    const h = line("nmr-1h", nmr("8.0"));
    for (const s of ["400\u00a0MHz", "H\u00a0NMR", "DMSO\u2011<i>d</i>", "<i>δ</i>\u00a07.26", "\u00a0=\u00a08.0\u00a0Hz", "H\u20112"]) assert.ok(h.includes(s), `${s} in ${h}`);
    assert.strictEqual(protectUnits("12 mg in 3 mL at 20 °C, 4 more, 5 Minuten"), "12\u00a0mg in 3\u00a0mL at 20\u00a0°C, 4 more, 5 Minuten");
});

test("HRMS formula with the adduct", () => {
    const v = { ionization: "ESI", ion: "[M+H]+", found: "59.0490" };
    setLineStyle({ ionFormula: "adduct" });
    assert.match(plain(line("hrms", v, "C3H6O")), /C3H6OH \[M\+H\]\+ 59\.0491, found 59\.0490/);
    setLineStyle({});
    assert.match(plain(line("hrms", v, "C3H6O")), /C3H7O \[M\+H\]\+/);
});
