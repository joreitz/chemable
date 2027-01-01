// scripts/build_reaction_db.js
// Baut data/named-reactions.yaml und data/functional-groups.yaml aus den Daten von Rxn-INSIGHT.
//
// Quelle (MIT, (c) 2024 Maarten Dobbelaere), JSON-Lines:
//   https://raw.githubusercontent.com/mrodobbe/Rxn-INSIGHT/master/src/rxn_insight/data/smirks.json
//   https://raw.githubusercontent.com/mrodobbe/Rxn-INSIGHT/master/src/rxn_insight/data/functional_groups.json
// Herunterladen in einen Ordner, dann:
//   node scripts/build_reaction_db.js <ordner>
// Die erzeugten Dateien werden eingecheckt; das Skript braucht man nur zum Aktualisieren.
const fs = require("fs"), path = require("path");

const src = process.argv[2];
if (!src) { console.error("usage: node scripts/build_reaction_db.js <folder with smirks.json, functional_groups.json>"); process.exit(1); }
const root = path.join(__dirname, "..");
const lines = f => fs.readFileSync(path.join(src, f), "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));

// Namen der Quelle lesbar machen:
//   "{Schotten-Baumann_amide}"          -> "Schotten-Baumann amide"   (geschweift = Kürzel, _ trennt Wörter)
//   "Alcohol to chloride_POCl3_ortho"   -> "Alcohol to chloride (POCl3, ortho)"   (_ trennt die Variante ab)
function tidy(name) {
    const m = name.match(/^\{(.*)\}$/);
    if (m) return m[1].replace(/_/g, " ").trim();
    const [base, ...rest] = name.trim().split("_");
    return rest.length ? `${base} (${rest.join(", ")})` : base;
}

const reactions = [], seen = new Set();
let renamed = 0, dropped = 0;
for (const e of lines("smirks.json")) {
    const name = tidy(e.name), smirks = e.smirks.trim();
    if (name !== e.name) renamed++;
    const key = name + "\u0000" + smirks;
    if (seen.has(key)) { dropped++; continue; }
    seen.add(key);
    reactions.push({ name, smirks });
}
reactions.sort((a, b) => a.name.localeCompare(b.name) || a.smirks.localeCompare(b.smirks));

const groups = lines("functional_groups.json")
    .map(g => ({ name: g.name.trim(), pattern: g.pattern.trim() }))
    .sort((a, b) => a.name.localeCompare(b.name));

// JSON-Strings sind gültige YAML-Skalare: damit sind Klammern, Doppelpunkte und # in SMARTS sicher.
const q = s => JSON.stringify(s);
const head = (what, extra) => `# ${what}
# Erzeugt von scripts/build_reaction_db.js - nicht von Hand bearbeiten, sondern das Skript erneut laufen lassen.
#
# Quelle: Rxn-INSIGHT, https://github.com/mrodobbe/Rxn-INSIGHT (MIT, (c) 2024 Maarten Dobbelaere)
# Dobbelaere et al., "Rxn-INSIGHT: fast chemical reaction analysis using bond-electron matrices",
# J. Cheminform. 16, 37 (2024). Lizenztext: THIRD-PARTY-NOTICES.
${extra}`;

fs.writeFileSync(path.join(root, "data/named-reactions.yaml"),
    head("Benannte Reaktionen als Reaktions-SMARTS (vorwaerts geschrieben).",
         "# Jeder Eintrag: name (Anzeige) und smirks (Muster fuer RDKit).\n") +
    reactions.map(r => `- name: ${q(r.name)}\n  smirks: ${q(r.smirks)}\n`).join("") , "utf8");

fs.writeFileSync(path.join(root, "data/functional-groups.yaml"),
    head("Funktionelle Gruppen als SMARTS, fuer die Beschreibung 'was hat sich geaendert'.",
         "# Liste nach Ertl, Umfang und Schreibweise wie in Rxn-INSIGHT.\n") +
    groups.map(g => `- name: ${q(g.name)}\n  pattern: ${q(g.pattern)}\n`).join(""), "utf8");

console.log(`named-reactions.yaml: ${reactions.length} Eintraege (${renamed} Namen entklammert, ${dropped} Dubletten entfernt)`);
console.log(`functional-groups.yaml: ${groups.length} Eintraege`);
