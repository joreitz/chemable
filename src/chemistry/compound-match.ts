// src/chemistry/compound-match.ts
// Gleiche Verbindung im Projekt finden: gleiche Summenformel, dann gleicher kanonischer SMILES (RDKit).
// So bekommt eine unbenannte Struktur beim Autodetect denselben Namen bzw. dieselbe Nummer wie in den
// anderen Zeichnungen des Projekts (Aceton bleibt "1"), auch wenn sie anders gezeichnet ist (Kekulé-Formen).
import { moleculeInfo } from "./rdkit-3d";
import type { Compound } from "../io/project";

const cache = new Map<string, Promise<string | null>>();
export function canonical(smiles: string): Promise<string | null> {
    let p = cache.get(smiles);
    if (!p) { p = moleculeInfo(smiles).then(i => i.smiles, () => null); cache.set(smiles, p); }
    return p;
}

// Name einer benannten Verbindung des Projekts mit derselben Struktur, sonst null
export async function sameCompoundName(smiles: string | undefined, formula: string, compounds: Compound[]): Promise<string | null> {
    if (!smiles || !formula) return null;
    const cands = compounds.filter(c => c.occurrences.some(o => o.formula === formula && o.smiles));
    if (!cands.length) return null;
    const mine = await canonical(smiles);
    if (!mine) return null;
    for (const c of cands)
        for (const o of c.occurrences)
            if (o.formula === formula && o.smiles && (o.smiles === smiles || await canonical(o.smiles) === mine)) return c.name;
    return null;
}
