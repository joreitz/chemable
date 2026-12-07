// src/chemistry/knowitall-db.ts
// Optionale KnowItAll-Datenbank <Benutzerdaten>/smiles_to_name.json: { "<SMILES>": { name, iupac } }.
// Wird vom KnowItAll-Plugin (Name zur Zeichnung) und von den Ansatztabellen (Name ↔ SMILES) benutzt.
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer } from "electron";

type Entry = { name?: string; iupac?: string } | string;
let db: Record<string, Entry> = {};
let byName: Map<string, string> | null = null;
let loading: Promise<void> | null = null;

export function loadKnowItAll(): Promise<void> {
    if (!loading) loading = ipcRenderer.invoke("get-user-data-path").then((dir: string) => {
        const p = path.join(dir, "smiles_to_name.json");
        if (fs.existsSync(p)) db = JSON.parse(fs.readFileSync(p, "utf8"));
    }).catch(e => console.warn("KnowItAll database not loaded:", e));
    return loading;
}

const nameOf = (e: Entry | undefined) => typeof e === "string" ? e : e?.name;
export const knowItAllSize = () => Object.keys(db).length;

// Name zu einem SMILES (oder null)
export function kiaLookup(smiles: string): { name: string; iupac?: string } | null {
    const e = db[smiles];
    const name = nameOf(e);
    return name ? { name, iupac: typeof e === "object" ? e.iupac : undefined } : null;
}

// SMILES zu einem Namen (Name oder IUPAC-Name, Groß-/Kleinschreibung egal)
export function kiaSmilesFor(name: string): string | null {
    if (!byName) {
        byName = new Map();
        for (const [smi, e] of Object.entries(db)) {
            const n = nameOf(e); if (n) byName.set(n.trim().toLowerCase(), smi);
            if (typeof e === "object" && e.iupac) byName.set(e.iupac.trim().toLowerCase(), smi);
        }
    }
    return byName.get(name.trim().toLowerCase()) ?? null;
}
