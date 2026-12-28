// src/io/yaml.ts
// YAML für Dateien, die man selbst lesen oder von Hand ändern soll: Analytik (data.yaml, overview.yaml), eigene
// Messmethoden, SI-Vorlage, Ansatztabellen (.chemtable), Reaktionsvorlagen (.chemreaction), Stil (style.yaml)
// und die Beschreibung für "chemable --scheme". Zeichnungen (.chem) und die Daten in kopierten Bildern bleiben JSON.
// YAML ist eine Obermenge von JSON: ältere JSON-Dateien lassen sich weiter lesen.
// Kernschema (YAML 1.2): "yes", "no" und Datumsangaben bleiben Text und werden nicht umgedeutet.
import * as fs from "fs";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const jsyaml = require("js-yaml");

export function parseYaml(text: string): any {
    return jsyaml.load(text, { schema: jsyaml.CORE_SCHEMA });
}

// Schreiben: Blockstil, aber kurze Listen aus einfachen Werten in einer Zeile ([8.05, d, 7.6, 2]),
// damit Peak-Tabellen und Spaltenlisten lesbar bleiben. Einzelwerte quotiert js-yaml (z. B. '400' als Text).
const FLOW_MAX = 100;
const isScalar = (v: unknown) => v === null || typeof v !== "object";
function scalarText(v: unknown): string {
    return String(jsyaml.dump(v, { schema: jsyaml.CORE_SCHEMA, lineWidth: -1 })).replace(/\n$/, "");
}
// In [ … ] sind Komma und Klammern Trennzeichen: solche Texte in Hochkommas
function flowScalar(v: unknown): string {
    const t = scalarText(v);
    if (typeof v !== "string" || /^['"]/.test(t) || !/[,[\]{}#]|: /.test(t)) return t;
    return "'" + v.replace(/'/g, "''") + "'";
}
function flowList(a: unknown[]): string | null {
    if (!a.every(isScalar) || a.some(v => typeof v === "string" && /\n/.test(v))) return null;
    const s = "[" + a.map(flowScalar).join(", ") + "]";
    return s.length <= FLOW_MAX ? s : null;
}
function emit(v: unknown, ind: string, out: string[], first: string) {
    // first: was vor dem Wert in derselben Zeile steht ("key:" oder "-"), ind: Einrückung der Folgezeilen
    if (isScalar(v)) {
        const t = scalarText(v);
        if (!t.includes("\n")) { out.push(`${first} ${t}`); return; }
        const [head, ...rest] = t.split("\n");                 // |- und eingerückte Zeilen
        out.push(`${first} ${head}`);
        for (const l of rest) out.push(l ? ind + l : "");
        return;
    }
    if (Array.isArray(v)) {
        if (!v.length) { out.push(`${first} []`); return; }
        const f = flowList(v);
        if (f) { out.push(`${first} ${f}`); return; }
        out.push(first);
        for (const it of v) emitItem(it, ind, out);
        return;
    }
    const keys = Object.keys(v as object);
    if (!keys.length) { out.push(`${first} {}`); return; }
    out.push(first);
    for (const k of keys) emit((v as any)[k], ind + "  ", out, `${ind}  ${scalarText(k)}:`);
}
function emitItem(it: unknown, ind: string, out: string[]) {
    // Listeneintrag: "- wert", bei Objekten der erste Schlüssel in derselben Zeile wie "-"
    if (it && typeof it === "object" && !Array.isArray(it) && Object.keys(it).length) {
        const keys = Object.keys(it);
        keys.forEach((k, i) => emit((it as any)[k], ind + "  ", out, `${i ? ind + "  " : ind + "- "}${scalarText(k)}:`));
        return;
    }
    emit(it, ind + "  ", out, `${ind}-`);
}

export function toYaml(value: unknown): string {
    const v = JSON.parse(JSON.stringify(value ?? null));      // wie JSON: undefined fällt weg
    if (isScalar(v) || (Array.isArray(v) && !v.length)) return scalarText(v) + "\n";
    const out: string[] = [];
    if (Array.isArray(v)) for (const it of v) emitItem(it, "", out);
    else for (const k of Object.keys(v)) emit(v[k], "", out, `${scalarText(k)}:`);
    return out.join("\n") + "\n";
}

export const readYamlFile = (p: string): any => parseYaml(fs.readFileSync(p, "utf8"));

// Schreibt YAML; ersetzt dabei eine ältere JSON-Fassung derselben Daten (data.json → data.yaml)
export function writeYamlFile(p: string, value: unknown, replaces?: string) {
    fs.writeFileSync(p, toYaml(value), "utf8");
    if (replaces && replaces !== p) try { fs.unlinkSync(replaces); } catch { /* gab es nicht */ }
}

// Erste vorhandene Datei (neue YAML-Fassung vor der alten JSON-Fassung)
export const firstExisting = (...paths: string[]): string | null => paths.find(p => fs.existsSync(p)) ?? null;
