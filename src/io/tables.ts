// src/io/tables.ts
// Ansatztabellen (.chemtable, YAML; ältere Tabellen im JSON-Format lassen sich weiter öffnen): Datenmodell, Laden/Speichern und Stöchiometrie-Rechnung.
// Einheiten: n in mmol, m in mg, V in mL, c in mol/L, ρ in g/mL, M in g/mol.
import { protectUnits } from "./typography";
import { readYamlFile, writeYamlFile } from "./yaml";
import * as fs from "fs";
import { parseLabel } from "../chemistry/formula";

export type Role = "reactant" | "reagent" | "catalyst" | "solvent" | "product";
export const ROLES: { key: Role; label: string }[] = [
    { key: "reactant", label: "Reactant" }, { key: "reagent", label: "Reagent" }, { key: "catalyst", label: "Catalyst" },
    { key: "solvent", label: "Solvent" }, { key: "product", label: "Product" },
];
export type Driver = "equiv" | "n" | "m" | "V" | "cRxn";

export interface TableRow {
    id: string;
    role: Role;
    name: string;            // Verknüpfung zur Struktur: gleicher Name = gleiche Verbindung
    M?: number;              // nur wenn von Hand überschrieben
    equiv?: number; n?: number; m?: number; V?: number;   // je nach driver eingegeben
    rho?: number; c?: number;
    driver: Driver;          // welche Größe die Menge dieser Zeile bestimmt
    mActual?: number;        // Produkt: Auswaage (mg)
    cRxn?: number;           // Lösungsmittel: Reaktionskonzentration (mol/L, bezogen auf den Bezug) → Volumen
    note?: string;
    mol?: string;            // Struktur-ID in der Zeichnung (Autodetect): Umbenennen dort benennt die Zeile mit um
    lookup?: { M: number; formula?: string; from: string };   // nachgeschlagen (KnowItAll, PubChem), falls nicht gezeichnet
}
export interface ReactionTable {
    type: "chemable-table"; version: 1;
    title: string; date: string; notes: string;
    si?: string;                 // Durchführung fürs SI (Stichpunkte, siehe analytics/si-phrases); leer: notes
    reference: string | null;    // Bezugssubstanz (1 equiv)
    rows: TableRow[];
    drawing?: string;            // Zeichnung, zu der die Tabelle gehört (relativ zum Tabellenordner)
    // Reaktionskontrolle (Roh-NMR, DC-Foto …): Dateien in <Projekt>/analytics/_rxn_<Tabelle>/
    control?: { file: string; original: string; kind: string; preview?: string; caption?: string }[];
    controlDir?: string;         // Ordnername unter analytics/ (bleibt beim Umbenennen der Tabelle gleich)
}

export const newRowId = () => "r" + Math.random().toString(36).slice(2, 9);

export function emptyTable(title: string): ReactionTable {
    const d = new Date(), pad = (n: number) => String(n).padStart(2, "0");   // lokales Datum, nicht UTC
    return { type: "chemable-table", version: 1, title, date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
             notes: "", reference: null, rows: [] };
}
export function newRow(role: Role = "reactant", name = ""): TableRow {
    // Lösungsmittel werden über das Volumen angegeben, alles andere über Äquivalente
    return role === "solvent" ? { id: newRowId(), role, name, driver: "V" } : { id: newRowId(), role, name, driver: "equiv", equiv: 1 };
}

export function readTable(p: string): ReactionTable {
    const d = readYamlFile(p);
    if (d?.type !== "chemable-table") throw new Error("not a Chemable table");
    return { ...emptyTable(""), ...d, rows: (d.rows ?? []).map((r: TableRow) => ({ ...r, driver: r.driver ?? "equiv" })) };
}
export function writeTable(p: string, t: ReactionTable) {
    writeYamlFile(p, t);
}

// --- Rechnung ---
export interface MolarInfo { M: number | null; source: "drawing" | "manual" | "database" | "lookup" | null; formula?: string; warning?: string; rho?: number; from?: string;
                             interpreted?: boolean }   // nur ein Label, als Summenformel gelesen (NBS = N+B+S?) – Nachschlagen hat Vorrang
export interface RowResult {
    M: number | null; source: MolarInfo["source"]; formula?: string; interpreted?: boolean;
    equiv: number | null; n: number | null; m: number | null; V: number | null;
    nTheo?: number | null; yieldPct?: number | null; nIso?: number | null;
    cRxn?: number | null;    // Lösungsmittel: Reaktionskonzentration
    from?: string;           // Quelle einer nachgeschlagenen Molmasse
    warnings: string[];
}

const ok = (v: number | undefined | null): v is number => typeof v === "number" && Number.isFinite(v);

export function computeTable(t: ReactionTable, resolve: (name: string) => MolarInfo): Map<string, RowResult> {
    const out = new Map<string, RowResult>();
    const info = new Map<string, MolarInfo>();
    for (const r of t.rows) {
        const auto = resolve(r.name);
        info.set(r.id, ok(r.M) ? { M: r.M, source: "manual", formula: auto.formula, rho: auto.rho }
            : (auto.M == null || auto.interpreted) && r.lookup ? { M: r.lookup.M, source: "lookup", formula: r.lookup.formula, from: r.lookup.from, rho: auto.rho }
            : auto);
    }
    // Eigene Dichte hat Vorrang vor der aus der Reagenzienliste
    const rhoOf = (r: TableRow) => ok(r.rho) ? r.rho : info.get(r.id)!.rho;
    // Stoffmenge aus der jeweils eingegebenen Größe
    const nFrom = (r: TableRow, M: number | null): number | null => {
        if (r.driver === "n" && ok(r.n)) return r.n;
        if (r.driver === "m" && ok(r.m)) return M ? r.m / M : null;
        if (r.driver === "V" && ok(r.V)) {
            if (ok(r.c)) return r.V * r.c;
            const rho = rhoOf(r);
            if (ok(rho) && M) return r.V * rho * 1000 / M;
        }
        return null;
    };
    const ref = t.rows.find(r => r.id === t.reference) ?? null;
    const nRef = ref ? nFrom(ref, info.get(ref.id)!.M) : null;

    for (const r of t.rows) {
        const mi = info.get(r.id)!, M = mi.M;
        const warnings: string[] = mi.warning ? [mi.warning] : [];
        let n: number | null = null, equiv: number | null = null;
        if (r === ref) { n = nRef; equiv = 1; }
        else if (r.driver === "equiv") { equiv = ok(r.equiv) ? r.equiv : null; n = equiv != null && nRef != null ? equiv * nRef : null; }
        else { n = nFrom(r, M); equiv = n != null && nRef ? n / nRef : null; }

        const res: RowResult = { M, source: mi.source, formula: mi.formula, from: mi.from, interpreted: mi.interpreted, equiv, n, m: null, V: null, warnings };
        if (r.role === "product") {
            // Produkt: theoretische Ausbeute; Menge aus Äquivalenten (Stöchiometrie), Ausbeute aus Auswaage
            res.nTheo = n;
            res.m = n != null && M ? n * M : null;
            res.nIso = ok(r.mActual) && M ? r.mActual / M : null;
            res.yieldPct = ok(r.mActual) && M && n ? (r.mActual / M) / n * 100 : null;
        } else if (r.role === "solvent" && (r.driver === "V" || r.driver === "cRxn")) {
            // Lösungsmittel: Volumen direkt oder aus der Reaktionskonzentration (mmol / (mol/L) = mL)
            const V = r.driver === "cRxn" ? (ok(r.cRxn) && r.cRxn > 0 && nRef ? nRef / r.cRxn : null) : (ok(r.V) ? r.V : null);
            const rho = rhoOf(r);
            res.V = V; res.equiv = null;
            res.cRxn = V && nRef ? nRef / V : null;
            res.m = V != null && ok(rho) ? V * rho * 1000 : null;
            res.n = res.m != null && M ? res.m / M : null;
        } else {
            res.m = r.driver === "m" && ok(r.m) ? r.m : n != null && M ? n * M : null;
            const rho = rhoOf(r);
            res.V = r.driver === "V" && ok(r.V) ? r.V : ok(r.c) && n != null ? n / r.c : ok(rho) && res.m != null ? res.m / (rho * 1000) : null;
        }
        if (!M && r.role !== "solvent" && r.name.trim()) warnings.push("Molar mass unknown – draw and name the structure, or enter M.");
        if (mi.source === "lookup") warnings.push(`Molar mass looked up by name in ${mi.from ?? "a database"}${mi.formula ? ` (${mi.formula})` : ""}. Not checked – make sure it is the right compound, or draw it or enter M.`);
        else if (mi.interpreted) warnings.push(`Molar mass from the label read as a formula (${mi.formula ?? ""}). Check it, or enter M.`);
        out.set(r.id, res);
    }
    return out;
}

// Zahlen lesbar runden (signifikante Stellen je nach Größe)
export function fmt(v: number | null | undefined, digits = 3): string {
    if (v == null || !Number.isFinite(v)) return "";
    const a = Math.abs(v);
    const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? Math.max(0, digits - 2) : a >= 1 ? digits - 1 : digits;
    return String(Number(v.toFixed(d)));
}

// --- Ausgabe (Kopieren, Drucken) ---
export const OUT_COLS = [
    { key: "role", label: "Role" }, { key: "name", label: "Compound" }, { key: "formula", label: "Formula" },
    { key: "M", label: "M (g/mol)" }, { key: "equiv", label: "equiv" }, { key: "n", label: "n (mmol)" },
    { key: "m", label: "m (mg)" }, { key: "rho", label: "ρ (g/mL)" }, { key: "c", label: "c (M)" },
    { key: "V", label: "V (mL)" }, { key: "note", label: "Note" },
] as const;
export type OutCol = typeof OUT_COLS[number]["key"];
export interface OutOptions { cols: Partial<Record<OutCol, boolean>>; skipEmpty: boolean; decimalComma: boolean }
const TEXT_COLS = new Set<OutCol>(["role", "name", "formula", "note"]);

// Name wie eine Formel gesetzt, wenn er eine ist (PPh3 → PPh₃, I2 → I₂, TsOH·H2O); Nummern und Namen ("11", "3a",
// "2,4,6-Trichlorobenzoyl chloride") bleiben, wie sie sind
export function nameAsFormula(name: string): string {
    const n = name.trim();
    if (!/\d/.test(n) || /\s/.test(n) || !/^[A-Z(]/.test(n)) return name;
    const parts = n.split(/[·•*.](?=\d*[A-Z(])/);
    if (!parts.every(p => parseLabel(p.replace(/^\d+/, "")))) return name;
    return n.replace(/(?<=[A-Za-z)\]])\d+/g, d => d.replace(/\d/g, c => "₀₁₂₃₄₅₆₇₈₉"[+c])).replace(/[*•]/g, "·");
}

// Dasselbe für einen ganzen Satz: nur Wörter, die wirklich Summenformeln sind, werden tiefgestellt
// ("dried over MgSO4" → MgSO₄, "flash column chromatography (SiO2, 10:1)" → SiO₂; "GP1" und "27" bleiben).
export function formulasInText(text: string): string {
    return text.replace(/\S+/g, w => {
        const m = /^([([{"'„»]*)(.*?)([)\]}"'“«.,;:!?]*)$/.exec(w);
        if (!m || !m[2]) return w;
        return m[1] + nameAsFormula(m[2]) + m[3];
    });
}

// Zellen der Tabelle als Text. Produkt: equiv = Ausbeute in %, n/m isoliert (sonst theoretisch).
// Lösungsmittel: equiv = Reaktionskonzentration.
export function tableCells(t: ReactionTable, results: Map<string, RowResult>, o: OutOptions) {
    const f = (v: number | null | undefined, d = 3) => { const s = fmt(v, d); return o.decimalComma ? s.replace(".", ",") : s; };
    const unit = (s: string, u: string) => s ? `${s} ${u}` : "";
    let cols = OUT_COLS.filter(c => o.cols[c.key] !== false);
    const rows = t.rows.map(r => {
        const x = results.get(r.id);
        const isP = r.role === "product", isS = r.role === "solvent";
        const v: Record<OutCol, string> = {
            role: ROLES.find(q => q.key === r.role)?.label ?? r.role,
            name: nameAsFormula(r.name), formula: x?.formula ?? "",
            M: x?.M != null ? (o.decimalComma ? x.M.toFixed(2).replace(".", ",") : x.M.toFixed(2)) : "",
            equiv: isP ? unit(f(x?.yieldPct, 3), "%") : isS ? unit(f(x?.cRxn), "M") : f(x?.equiv),
            // Lösungsmittel: nur Volumen und Konzentration, keine mmol/mg
            n: isS ? "" : f(isP ? (x?.nIso ?? x?.nTheo) : x?.n),
            m: isS ? "" : f(isP ? (r.mActual ?? x?.m) : x?.m, isP && r.mActual != null ? 4 : 3),
            rho: f(r.rho), c: f(r.c), V: f(x?.V), note: r.note ?? "",
        };
        return v;
    });
    if (o.skipEmpty) cols = cols.filter(c => rows.some(r => r[c.key] !== ""));
    return { head: cols.map(c => c.label as string), rows: rows.map(r => cols.map(c => r[c.key])),
             numeric: cols.map(c => !TEXT_COLS.has(c.key)), keys: cols.map(c => c.key as string) };
}

// --- Durchführung mit Platzhaltern ---
// {SM} / {SM2} Edukte, {P} / {P2} Produkte, sonst der Name einer Zeile ({NaBH4}). Mit Feld: {SM.m} mg,
// {SM.n} mmol, {SM.V} mL, {NaBH4.equiv}, {SM.M} g/mol, {SM.c} M, {P.yield} % (Produkt: Auswaage). Im Textfeld bleiben die
// Platzhalter stehen; Druck, Export und Kopie setzen die aktuellen Namen und Mengen ein (fehlt ein Wert: ___).
export const PROC_TOKEN = /\{([^{}\n]+?)\}/g;
const FIELDS = new Set(["m", "n", "V", "equiv", "eq", "M", "c", "yield"]);
const compoundKeyOf = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

function rowFor(t: ReactionTable, ref: string): TableRow | undefined {
    const alias = /^(SM|P)(\d*)$/.exec(ref.trim());
    if (alias) {
        const list = t.rows.filter(r => r.role === (alias[1] === "SM" ? "reactant" : "product"));
        return list[(alias[2] ? +alias[2] : 1) - 1];
    }
    return t.rows.find(r => compoundKeyOf(r.name) === compoundKeyOf(ref));
}

export function procedureText(t: ReactionTable, results: Map<string, RowResult>, decimalComma = false,
                              opts: { text?: string; extra?: Record<string, string> } = {}): string {
    const f = (v: number | null | undefined, d = 3) => { const s = fmt(v, d); return !s ? "___" : decimalComma ? s.replace(".", ",") : s; };
    return protectUnits(formulasInText((opts.text ?? t.notes).replace(PROC_TOKEN, (whole, inner: string) => {
        // Zusätzliche Platzhalter von außen ({appearance} aus der Analytik)
        const own = opts.extra?.[inner.trim()];
        if (own != null) return own || "___";
        const dot = inner.lastIndexOf(".");
        const field = dot > 0 && FIELDS.has(inner.slice(dot + 1).trim()) ? inner.slice(dot + 1).trim() : null;
        const r = rowFor(t, field ? inner.slice(0, dot) : inner);
        if (!r) return whole;
        if (!field) return r.name || "___";
        const x = results.get(r.id), isP = r.role === "product";
        switch (field) {
            // Produkt: nur die Auswaage (die theoretische Menge wäre im Text irreführend)
            case "m": return f(isP ? r.mActual : x?.m);
            case "n": return f(isP ? x?.nIso : x?.n);
            case "V": return f(x?.V);
            case "equiv": case "eq": return f(r.role === "catalyst" && x?.equiv != null ? x.equiv : x?.equiv);
            case "M": return x?.M != null ? (decimalComma ? x.M.toFixed(2).replace(".", ",") : x.M.toFixed(2)) : "___";
            case "c": return f(r.c ?? x?.cRxn);
            case "yield": return f(x?.yieldPct);
        }
        return whole;
    })));
}

// Für eine Reaktionsvorlage: Namen der Edukte/Produkte und die berechneten Mengen aller Zeilen durch
// Platzhalter ersetzen. Die Zeile "Conditions: …" kommt nicht mit (die Bedingungen stehen in der Vorlage).
export function procedureToTemplate(t: ReactionTable, results: Map<string, RowResult>): { text: string; count: number } {
    let text = t.notes.split(/\r?\n/).filter(l => !/^\s*conditions:/i.test(l)).join("\n").trim();
    let count = 0;
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const ref = (r: TableRow) => {
        const same = t.rows.filter(q => q.role === r.role);
        const i = same.indexOf(r) + 1;
        return r.role === "reactant" ? (i > 1 ? `SM${i}` : "SM") : r.role === "product" ? (i > 1 ? `P${i}` : "P") : r.name.trim();
    };
    // Mengen: jede Zahl mit Einheit, die (gerundet) zu einem berechneten Wert passt. Passen mehrere Zeilen,
    // gewinnt die, deren Name im Text am nächsten davor steht ("NaBH4 (33 mg, 0.87 mmol)")
    const UNIT: Record<string, string> = { mg: "m", mmol: "n", ml: "V", equiv: "equiv", "equiv.": "equiv", eq: "equiv", "eq.": "equiv", "%": "yield" };
    const value = (r: TableRow, field: string): number | null | undefined => {
        const x = results.get(r.id); if (!x) return null;
        const isP = r.role === "product";
        return field === "m" ? (isP ? r.mActual : x.m) : field === "n" ? (isP ? x.nIso : x.n)
             : field === "V" ? x.V : field === "equiv" ? (isP ? null : x.equiv) : field === "yield" ? (isP ? x.yieldPct : null) : null;
    };
    text = text.replace(/(?<![\d.,{])(\d+(?:[.,]\d+)?)(\s*)(mg|mmol|mL|ml|equiv\.?|eq\.?|%)(?![A-Za-z])/g, (whole, num: string, sp: string, unit: string, pos: number) => {
        const field = UNIT[unit.toLowerCase()];
        const v = parseFloat(num.replace(",", "."));
        const dec = (num.split(/[.,]/)[1] ?? "").length;
        const tol = 0.5 * Math.pow(10, -dec) + Math.abs(v) * 0.01;
        const hits = t.rows.filter(r => r.name.trim()).filter(r => { const w = value(r, field); return w != null && Number.isFinite(w) && Math.abs(w - v) <= tol; });
        if (!hits.length) return whole;
        const before = text.slice(Math.max(0, pos - 80), pos).toLowerCase();
        const near = (r: TableRow) => before.lastIndexOf(r.name.trim().toLowerCase());
        const r = hits.length === 1 ? hits[0] : [...hits].sort((a, b) => near(b) - near(a))[0];
        count++;
        return `{${ref(r)}.${field}}${sp}${unit}`;
    });
    // Namen der Edukte und Produkte (längste zuerst). Reine Nummern nur vor "(" oder nach "gave", "compound" …,
    // sonst träfe es jede Zahl
    const named = t.rows.filter(r => (r.role === "reactant" || r.role === "product") && r.name.trim())
        .sort((a, b) => b.name.trim().length - a.name.trim().length);
    for (const r of named) {
        const n = r.name.trim();
        const re = /^\d+[a-z]?$/.test(n)
            ? new RegExp(`(?<![\\w{.])${esc(n)}(?=\\s*\\()|(?<=\\b(?:gave|give|afforded|afford|furnished|yielded|provided|obtained|compound|product|of)\\s+)${esc(n)}(?![\\w.,]\\d)(?![\\w}])`, "gi")
                                          : new RegExp(`(?<![\\w{])${esc(n)}(?![\\w}])`, "gi");
        text = text.replace(re, () => { count++; return `{${ref(r)}}`; });
    }
    return { text, count };
}
