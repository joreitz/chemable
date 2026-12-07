// src/io/tables.ts
// Ansatztabellen (.chemtable): Datenmodell, Laden/Speichern und Stöchiometrie-Rechnung.
// Einheiten: n in mmol, m in mg, V in mL, c in mol/L, ρ in g/mL, M in g/mol.
import * as fs from "fs";

export type Role = "reactant" | "reagent" | "catalyst" | "solvent" | "product";
export const ROLES: { key: Role; label: string }[] = [
    { key: "reactant", label: "Reactant" }, { key: "reagent", label: "Reagent" }, { key: "catalyst", label: "Catalyst" },
    { key: "solvent", label: "Solvent" }, { key: "product", label: "Product" },
];
export type Driver = "equiv" | "n" | "m" | "V";

export interface TableRow {
    id: string;
    role: Role;
    name: string;            // Verknüpfung zur Struktur: gleicher Name = gleiche Verbindung
    M?: number;              // nur wenn von Hand überschrieben
    equiv?: number; n?: number; m?: number; V?: number;   // je nach driver eingegeben
    rho?: number; c?: number;
    driver: Driver;          // welche Größe die Menge dieser Zeile bestimmt
    mActual?: number;        // Produkt: Auswaage (mg)
    note?: string;
}
export interface ReactionTable {
    type: "chemable-table"; version: 1;
    title: string; date: string; notes: string;
    reference: string | null;    // Bezugssubstanz (1 equiv)
    rows: TableRow[];
    drawing?: string;            // Zeichnung, zu der die Tabelle gehört (relativ zum Tabellenordner)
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
    const d = JSON.parse(fs.readFileSync(p, "utf8"));
    if (d.type !== "chemable-table") throw new Error("not a Chemable table");
    return { ...emptyTable(""), ...d, rows: (d.rows ?? []).map((r: TableRow) => ({ ...r, driver: r.driver ?? "equiv" })) };
}
export function writeTable(p: string, t: ReactionTable) {
    fs.writeFileSync(p, JSON.stringify(t, null, 1), "utf8");
}

// --- Rechnung ---
export interface MolarInfo { M: number | null; source: "drawing" | "manual" | "database" | null; formula?: string; warning?: string; rho?: number }
export interface RowResult {
    M: number | null; source: MolarInfo["source"]; formula?: string;
    equiv: number | null; n: number | null; m: number | null; V: number | null;
    nTheo?: number | null; yieldPct?: number | null;
    warnings: string[];
}

const ok = (v: number | undefined | null): v is number => typeof v === "number" && Number.isFinite(v);

export function computeTable(t: ReactionTable, resolve: (name: string) => MolarInfo): Map<string, RowResult> {
    const out = new Map<string, RowResult>();
    const info = new Map<string, MolarInfo>();
    for (const r of t.rows) {
        const auto = resolve(r.name);
        info.set(r.id, ok(r.M) ? { M: r.M, source: "manual", formula: auto.formula, rho: auto.rho } : auto);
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

        const res: RowResult = { M, source: mi.source, formula: mi.formula, equiv, n, m: null, V: null, warnings };
        if (r.role === "product") {
            // Produkt: theoretische Ausbeute; Menge aus Äquivalenten (Stöchiometrie), Ausbeute aus Auswaage
            res.nTheo = n;
            res.m = n != null && M ? n * M : null;
            res.yieldPct = ok(r.mActual) && M && n ? (r.mActual / M) / n * 100 : null;
        } else {
            res.m = r.driver === "m" && ok(r.m) ? r.m : n != null && M ? n * M : null;
            const rho = rhoOf(r);
            res.V = r.driver === "V" && ok(r.V) ? r.V : ok(r.c) && n != null ? n / r.c : ok(rho) && res.m != null ? res.m / (rho * 1000) : null;
        }
        if (!M && r.role !== "solvent" && r.name.trim()) warnings.push("Molar mass unknown – draw and name the structure, or enter M.");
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
