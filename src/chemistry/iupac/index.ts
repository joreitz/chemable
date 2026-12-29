// src/chemistry/iupac/index.ts
// Einstieg: Name und Stereodeskriptoren für ein gezeichnetes Molekül (zusammenhängende Atome + Bindungen).
import { Atom, Bond } from "../../types";
import { buildMol, Mol } from "./graph";
import { perceiveStereo } from "./cip";
import { Namer, Unsupported } from "./namer";

export { setResidueLookup } from "./graph";

export interface StereoLabel { atomId: number; label: "R" | "S" }
export interface BondLabel { bond: Bond; label: "E" | "Z" }
export interface NameResult {
    name: string | null;
    reason?: string;                 // warum kein Name (für Entwickler/Tooltip)
    centers: StereoLabel[];
    bonds: BondLabel[];
}

export function analyzeMol(mol: Mol): NameResult {
    const st = perceiveStereo(mol);
    const centers: StereoLabel[] = [];
    st.centers.forEach((label, i) => { const id = mol.atoms[i].src; if (id !== null) centers.push({ atomId: id, label }); });
    const bonds: BondLabel[] = [];
    st.bonds.forEach((label, bi) => { const b = mol.bonds[bi].src; if (b) bonds.push({ bond: b, label }); });
    try {
        const name = new Namer(mol, st).nameMolecule();
        return { name, centers, bonds };
    } catch (e) {
        if (e instanceof Unsupported) return { name: null, reason: e.message, centers, bonds };
        return { name: null, reason: "error: " + (e as Error).message, centers, bonds };
    }
}

export function nameStructure(atoms: Atom[], bonds: Bond[]): NameResult {
    const g = buildMol(atoms, bonds);
    if ("error" in g) return { name: null, reason: g.error, centers: [], bonds: [] };
    return analyzeMol(g.mol);
}
