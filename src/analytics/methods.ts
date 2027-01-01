// src/analytics/methods.ts
// Eingebaute Messmethoden. Eigene Methoden haben dasselbe Format und liegen in <userData>/analytics-methods.
import { readYamlFile, writeYamlFile } from "../io/yaml";
import * as fs from "fs";
import * as path from "path";
import { MethodDef, FieldDef } from "./model";

const SOLVENTS = ["CDCl3", "DMSO-d6", "CD3OD", "C6D6", "CD2Cl2", "acetone-d6", "CD3CN", "D2O", "THF-d8", "toluene-d8", "pyridine-d5", "TFA-d"];
const solvent: FieldDef = { key: "solvent", label: "Solvent", type: "choice", options: SOLVENTS };
const freq: FieldDef = { key: "freq", label: "Frequency", type: "number", unit: "MHz", placeholder: "400" };
const temp: FieldDef = { key: "temp", label: "Temperature", type: "number", unit: "K", placeholder: "298" };
const spectrum: FieldDef = { key: "spectrum", label: "Spectrum", type: "image" };
const MULT = ["s", "d", "t", "q", "p", "hept", "m", "dd", "dt", "td", "ddd", "dq", "qd", "br s", "br d", "AB", "ABq"];

export const BUILTIN_METHODS: MethodDef[] = [
    { id: "nmr-1h", label: "¹H NMR", group: "NMR",
      fields: [freq, solvent, temp,
        { key: "peaks", label: "Signals", type: "table", columns: [
            { key: "shift", label: "δ (ppm)", width: 90 }, { key: "mult", label: "Mult.", options: MULT, width: 60 },
            { key: "J", label: "J (Hz)", width: 90 }, { key: "nH", label: "nH", width: 40 }, { key: "assign", label: "Assignment" }],
          row: "{shift}[ ([{mult}][, <i>J</i> = {J} Hz][, {nH}H][, {assign}])]" },
        spectrum],
      line: "<sup>1</sup>H NMR ({freq} MHz, {solvent}[, {temp} K]) <i>δ</i> {peaks}" },
    { id: "nmr-13c", label: "¹³C NMR", group: "NMR",
      fields: [freq, solvent, temp,
        { key: "peaks", label: "Signals", type: "table", columns: [
            { key: "shift", label: "δ (ppm)", width: 90 }, { key: "mult", label: "Mult.", width: 50 }, { key: "J", label: "J (Hz)", width: 80 },
            { key: "nC", label: "nC", width: 40 }, { key: "assign", label: "Assignment" }],
          row: "{shift}[ ({mult}[, <i>J</i> = {J} Hz])][ ({nC}C)][ ({assign})]" },
        spectrum],
      line: "<sup>13</sup>C NMR ({freq} MHz, {solvent}[, {temp} K]) <i>δ</i> {peaks}" },
    { id: "nmr-x", label: "Other nucleus NMR", group: "NMR",
      fields: [{ key: "nucleus", label: "Nucleus", type: "choice", options: ["19F", "31P", "11B", "29Si", "15N", "77Se", "119Sn", "195Pt", "7Li", "27Al"] },
        { key: "decoupled", label: "Decoupling", type: "choice", options: ["{1H}", ""] }, freq, solvent, temp,
        { key: "peaks", label: "Signals", type: "table", columns: [
            { key: "shift", label: "δ (ppm)", width: 90 }, { key: "mult", label: "Mult.", options: MULT, width: 60 },
            { key: "J", label: "J (Hz)", width: 90 }, { key: "n", label: "n", width: 40 }, { key: "assign", label: "Assignment" }],
          row: "{shift}[ ([{mult}][, <i>J</i> = {J} Hz][, {n}{nucleusSymbol}][, {assign}])]" },
        spectrum],
      line: "{nucleus}[{decoupled}] NMR ({freq} MHz, {solvent}[, {temp} K]) <i>δ</i> {peaks}" },
    { id: "nmr-2d", label: "2D NMR", group: "NMR",
      fields: [{ key: "experiment", label: "Experiment", type: "choice", options: ["COSY", "HSQC", "HMBC", "NOESY", "ROESY", "TOCSY", "HSQC-TOCSY", "H2BC", "HOESY", "DOSY", "¹H,¹⁵N-HMBC"] },
        freq, solvent, temp,
        { key: "corr", label: "Correlations", type: "table", columns: [
            { key: "d1", label: "δ F2 (ppm)", width: 90 }, { key: "d2", label: "δ F1 (ppm)", width: 90 }, { key: "note", label: "Assignment" }],
          row: "{d1}/{d2}[ ({note})]", join: "; " },
        spectrum],
      line: "{experiment} ({freq} MHz, {solvent}[, {temp} K])[: {corr}]" },
    { id: "ir", label: "IR", group: "Optical",
      fields: [{ key: "technique", label: "Technique", type: "choice", options: ["ATR", "KBr", "film", "neat", "CHCl3", "Nujol"] },
        { key: "bands", label: "Bands", type: "table", columns: [
            { key: "nu", label: "ν̃ (cm⁻¹)", width: 90 }, { key: "int", label: "Intensity", options: ["s", "m", "w", "br", "vs", "sh"], width: 70 }, { key: "assign", label: "Assignment" }],
          row: "{nu}[ ({int})]" },
        spectrum],
      line: "IR ({technique}) <i>ν̃</i> = {bands} cm<sup>−1</sup>" },
    { id: "hrms", label: "HRMS", group: "MS",
      fields: [{ key: "ionization", label: "Ionization", type: "choice", options: ["ESI", "APCI", "EI", "CI", "MALDI", "APPI", "FD", "FAB", "nanoESI"] },
        { key: "analyzer", label: "Analyzer", type: "choice", options: ["", "TOF", "Q-TOF", "Orbitrap", "FT-ICR", "sector"] },
        { key: "ion", label: "Ion", type: "choice", options: ["[M+H]+", "[M+Na]+", "[M+K]+", "[M+NH4]+", "[M]+", "[M]+•", "[M−H]−", "[M+Cl]−", "[M+HCOO]−", "[M−Cl]+", "[2M+Na]+", "[M+2H]2+"] },
        { key: "ionformula", label: "Ion formula", type: "text", auto: "ms-formula", placeholder: "from structure + ion" },
        { key: "calcd", label: "Calcd m/z", type: "text", auto: "ms-calcd", placeholder: "from ion formula" },
        { key: "found", label: "Found m/z", type: "text" },
        spectrum],
      line: "HRMS ({ionization}[, {analyzer}]) <i>m</i>/<i>z</i> calcd for {ionformula} {ion} {calcd}, found {found}" },
    { id: "ms", label: "MS (peaks)", group: "MS",
      fields: [{ key: "ionization", label: "Ionization", type: "choice", options: ["EI, 70 eV", "ESI", "APCI", "CI", "MALDI", "GC-MS (EI)", "LC-MS (ESI)"] },
        { key: "peaks", label: "Peaks", type: "table", columns: [
            { key: "mz", label: "m/z", width: 80 }, { key: "rel", label: "Rel. int. (%)", width: 80 }, { key: "assign", label: "Ion / fragment" }],
          row: "{mz}[ ({rel})][ {assign}]" },
        spectrum],
      line: "MS ({ionization}) <i>m</i>/<i>z</i> (%) {peaks}" },
    { id: "uvvis", label: "UV/Vis", group: "Optical",
      fields: [solvent, { key: "conc", label: "Concentration", type: "text" },
        { key: "bands", label: "Bands", type: "table", columns: [{ key: "lambda", label: "λmax (nm)", width: 90 }, { key: "eps", label: "ε (M⁻¹cm⁻¹)", width: 110 }],
          row: "{lambda}[ ({eps})]" },
        spectrum],
      line: "UV/Vis ({solvent}[, <i>c</i> = {conc}]) <i>λ</i><sub>max</sub> (<i>ε</i>) = {bands} nm" },
    { id: "fluor", label: "Fluorescence", group: "Optical",
      fields: [solvent, { key: "exc", label: "Excitation", type: "number", unit: "nm" },
        { key: "bands", label: "Emission", type: "table", columns: [{ key: "lambda", label: "λem (nm)", width: 90 }], row: "{lambda}" },
        { key: "qy", label: "Quantum yield Φ", type: "text" }, spectrum],
      line: "Fluorescence ({solvent}[, <i>λ</i><sub>exc</sub> = {exc} nm]) <i>λ</i><sub>em</sub> = {bands} nm[, <i>Φ</i> = {qy}]" },
    { id: "cd", label: "CD", group: "Optical",
      fields: [solvent, { key: "conc", label: "Concentration", type: "text" },
        { key: "bands", label: "Bands", type: "table", columns: [{ key: "lambda", label: "λ (nm)", width: 80 }, { key: "de", label: "Δε (M⁻¹cm⁻¹)", width: 110 }],
          row: "{lambda} ({de})" },
        spectrum],
      line: "CD ({solvent}[, <i>c</i> = {conc}]) <i>λ</i> (Δ<i>ε</i>) = {bands} nm" },
    { id: "epr", label: "EPR", group: "Other",
      fields: [{ key: "band", label: "Band", type: "choice", options: ["X-band", "Q-band", "W-band", "S-band"] },
        { key: "freq", label: "Frequency", type: "number", unit: "GHz", placeholder: "9.43" }, temp,
        { key: "medium", label: "Solvent / matrix", type: "text" },
        { key: "g", label: "g value(s)", type: "text", placeholder: "2.0031 or gx = …, gy = …" },
        { key: "hfc", label: "Hyperfine couplings", type: "table", columns: [
            { key: "nucleus", label: "Nucleus", width: 70 }, { key: "n", label: "n", width: 40 }, { key: "A", label: "A", width: 80 }, { key: "unit", label: "Unit", options: ["G", "mT", "MHz"], width: 60 }],
          row: "<i>A</i>([{n} ]{nucleus}) = {A}[ {unit}]" },
        spectrum],
      line: "EPR ({band}[, {freq} GHz][, {temp} K][, {medium}]) <i>g</i> = {g}[, {hfc}]" },
    { id: "mp", label: "Melting point", group: "Physical",
      fields: [{ key: "value", label: "mp", type: "text", unit: "°C", placeholder: "120–122" }, { key: "solvent", label: "Recrystallized from", type: "text" },
        { key: "note", label: "Note", type: "choice", options: ["", "decomp."] }],
      line: "mp {value} °C[ ({note})][ ({solvent})]" },
    { id: "rf", label: "Rf", group: "Physical",
      fields: [{ key: "value", label: "Rf", type: "text", placeholder: "0.35" }, { key: "eluent", label: "Eluent", type: "text", placeholder: "pentane/EtOAc 4:1" },
        { key: "stain", label: "Stain", type: "choice", options: ["", "UV", "KMnO4", "CAM", "anisaldehyde", "vanillin", "ninhydrin", "PMA", "iodine"] }],
      line: "<i>R</i><sub>f</sub> = {value} ({eluent})[, {stain}]" },
    { id: "rotation", label: "Optical rotation", group: "Physical",
      fields: [{ key: "value", label: "[α]", type: "text", placeholder: "+12.3" }, { key: "lambda", label: "Wavelength", type: "text", placeholder: "D", default: "D" },
        { key: "temp", label: "Temperature", type: "number", unit: "°C", placeholder: "20", default: "20" }, { key: "conc", label: "c (g/100 mL)", type: "text" }, solvent],
      line: "\\[<i>α</i>\\]<sub>{lambda}</sub><sup>{temp}</sup> = {value}[ ([<i>c</i> {conc}][, {solvent}])]" },
    { id: "ea", label: "Elemental analysis", group: "Physical",
      fields: [{ key: "formula", label: "Formula", type: "text", auto: "formula", placeholder: "from structure" },
        { key: "calcd", label: "Calcd", type: "text", auto: "ea-calcd", placeholder: "C, 71.98; H, 6.71" },
        { key: "found", label: "Found", type: "text", placeholder: "C, 71.90; H, 6.75" }],
      line: "Anal. calcd for {formula}: {calcd}. Found: {found}" },
    { id: "xray", label: "X-ray structure", group: "Other",
      fields: [{ key: "ccdc", label: "CCDC number", type: "text" }, { key: "note", label: "Note", type: "text" },
        { key: "image", label: "Structure picture", type: "image" }],
      line: "X-ray: CCDC {ccdc}[, {note}]" },
    { id: "other", label: "Other", group: "Other",
      fields: [{ key: "title", label: "Title", type: "text" }, { key: "text", label: "Text", type: "text" }, { key: "image", label: "Picture", type: "image" }],
      line: "{title}[: {text}]" },
];

// --- eigene Methoden ---
let methodsDir = "";
let custom: MethodDef[] = [];
const listeners: (() => void)[] = [];
export function onMethodsChanged(fn: () => void) { listeners.push(fn); }

export function initMethods(userData: string) {
    methodsDir = path.join(userData, "analytics-methods");
    loadCustom();
}
function loadCustom() {
    custom = [];
    try {
        // .yaml vor .json (ältere Fassung derselben Methode)
        const files = fs.readdirSync(methodsDir).filter(n => /\.(ya?ml|json)$/i.test(n)).sort((a, b) => Number(a.endsWith(".json")) - Number(b.endsWith(".json")));
        for (const f of files) {
            try {
                const m = readYamlFile(path.join(methodsDir, f)) as MethodDef;
                if (m?.id && m.label && Array.isArray(m.fields) && !custom.some(c => c.id === m.id)) custom.push({ ...m, custom: true });
            } catch { /* kaputte Datei überspringen */ }
        }
    } catch { /* Ordner fehlt */ }
}
export const methodsFolder = () => methodsDir;

// Von Plugins registrierte Methoden (z. B. Noahs Analytik-Bibliothek)
const pluginMethods: MethodDef[] = [];
export function registerMethod(m: MethodDef) {
    const i = pluginMethods.findIndex(q => q.id === m.id);
    if (i >= 0) pluginMethods[i] = m; else pluginMethods.push(m);
    listeners.forEach(f => f());
}

export function allMethods(): MethodDef[] {
    const ids = new Set<string>();
    const out: MethodDef[] = [];
    // eigene Methoden überschreiben eingebaute mit derselben ID
    for (const m of [...custom, ...pluginMethods, ...BUILTIN_METHODS]) if (!ids.has(m.id)) { ids.add(m.id); out.push(m); }
    return out;
}
export const methodById = (id: string) => allMethods().find(m => m.id === id);

export function saveCustomMethod(m: MethodDef) {
    fs.mkdirSync(methodsDir, { recursive: true });
    const clean = { ...m }; delete clean.custom;
    const base = path.join(methodsDir, m.id.replace(/[^\w.-]/g, "_"));
    writeYamlFile(base + ".yaml", clean, base + ".json");
    loadCustom();
    listeners.forEach(f => f());
}
export function deleteCustomMethod(id: string) {
    for (const ext of [".yaml", ".yml", ".json"])
        try { fs.unlinkSync(path.join(methodsDir, id.replace(/[^\w.-]/g, "_") + ext)); } catch { /* weg */ }
    loadCustom();
    listeners.forEach(f => f());
}
