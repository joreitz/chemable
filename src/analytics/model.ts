// src/analytics/model.ts
// Analytik zu einer Verbindung: Messmethoden (eingebaut oder selbst angelegt) beschreiben Felder und die
// Textzeile fürs SI; Einträge enthalten die Werte und angehängte Dateien (Spektren als Bild/PDF, Rohdaten).
// Ablage im Projektordner: analytics/<Name>/data.yaml + Dateien daneben. Format: docs/analytics-format.md

export type FieldType = "text" | "number" | "choice" | "table" | "image";
export interface ColumnDef { key: string; label: string; options?: string[]; width?: number }
export interface FieldDef {
    key: string;
    label: string;
    type: FieldType;
    unit?: string;
    options?: string[];          // choice: Vorschläge (frei eingebbar)
    columns?: ColumnDef[];       // table
    row?: string;                // table: Vorlage einer Zeile in der Textzeile, z. B. "{shift} ({mult}, {nH}H)"
    join?: string;               // table: Trenner der Zeilen (Standard ", ")
    auto?: "ms-calcd" | "ms-formula" | "ea-calcd" | "formula";   // wird berechnet, wenn leer
    format?: "solvent" | "formula" | "ion" | "nucleus";      // Satz im SI (Standard nach Schlüssel: solvent, ion, …formula, nucleus)
    placeholder?: string;
    default?: string;            // gilt, wenn leer und der Eintrag sonst Daten hat (Drehwert: 20 °C, D-Linie)
}
export interface MethodDef {
    id: string;
    label: string;               // Anzeige, z. B. "¹H NMR"
    fields: FieldDef[];
    line: string;                // Textzeile fürs SI: {feld}, [optional], <i>, <sup>, <sub>; \[ \] für eckige Klammern
    group?: string;              // NMR, MS, Optical, Physical, Other
    custom?: boolean;
    example?: string;            // Beispiel-Abbildung (Dateiname im Methodenordner), nur Anzeige
}
export interface AttachedFile {
    file: string;                // Dateiname im Ordner der Verbindung
    original: string;            // ursprünglicher Pfad (nur Info)
    kind: "image" | "pdf" | "svg" | "jcamp" | "bruker" | "mnova" | "csv" | "epr" | "other";
    preview?: string;            // Vorschaubild (SVG/PNG) im Ordner, für Anzeige und SI
    caption?: string;
}
export interface DataEntry {
    id: string;
    method: string;              // MethodDef.id
    values: Record<string, string | string[][]>;   // Tabelle: Zeilen × Spalten (Reihenfolge wie columns)
    files: AttachedFile[];
    created: number;
    note?: string;
    hidden?: boolean;            // nicht ins SI
}
export interface CompoundData {
    type: "chemable-analytics";
    version: 1;
    compound: string;            // Name in Chemable
    key?: string;                // Strukturschlüssel (kanonischer SMILES, gehasht) – findet Daten nach Umbenennen
    smiles?: string;
    formula?: string;
    entries: DataEntry[];
    appearance?: string;         // "colourless oil" – steht im SI in der Durchführung ({appearance})
    procedureFrom?: string;      // Ansatztabelle, deren Durchführung ins SI kommt (Pfad im Projekt);
                                 // leer: die einzige bzw. die erste, die diese Verbindung als Produkt hat
}

export const newId = () => Math.random().toString(36).slice(2, 10);
export const emptyData = (compound: string): CompoundData => ({ type: "chemable-analytics", version: 1, compound, entries: [] });
