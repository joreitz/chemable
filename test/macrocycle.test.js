// 2D-Layout der Makrozyklen (Python-Engine); ohne .venv mit RDKit übersprungen
const test = require("node:test"), assert = require("node:assert");
const { spawnSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path");
const py = [path.join(__dirname, "../.venv/bin/python"), path.join(__dirname, "../.venv/Scripts/python.exe")].find(p => fs.existsSync(p));

test("substituents of macrocycles point outwards", { skip: !py && "no .venv" }, () => {
    const r = spawnSync(py, [path.join(__dirname, "macrocycle_check.py")], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
