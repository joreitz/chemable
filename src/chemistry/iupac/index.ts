// src/chemistry/iupac/index.ts
// Einstieg: Name und Stereodeskriptoren für ein gezeichnetes Molekül (zusammenhängende Atome + Bindungen).
import { Atom, Bond } from "../../types";
import { buildMol, Mol } from "./graph";
import { perceiveStereo } from "./cip";
import { Namer, Unsupported } from "./namer";
import { nameComplex } from "./coord";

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

// einatomige Anionen und Hydroxid (Gegenionen in Salzen)
const ION: Record<string, string> = { "F,0,-1": "fluoride", "Cl,0,-1": "chloride", "Br,0,-1": "bromide", "I,0,-1": "iodide",
    "O,1,-1": "hydroxide", "O,0,-2": "oxide", "S,0,-2": "sulfide", "H,0,-1": "hydride" };

export function nameStructure(atoms: Atom[], bonds: Bond[]): NameResult {
    const g = buildMol(atoms, bonds);
    if ("error" in g) return { name: null, reason: g.error, centers: [], bonds: [] };
    const mol = g.mol;
    if (mol.atoms.length === 1) {
        const a = mol.atoms[0];
        const ion = ION[`${a.el},${a.h},${a.charge}`];
        if (ion) return { name: ion, centers: [], bonds: [] };
    }
    try {
        const cx = nameComplex(mol);
        if (cx) return {
            name: cx.name,
            centers: cx.stereo.centers.map(c => ({ atomId: c.src, label: c.label })),
            bonds: cx.stereo.bonds.map(b => ({ bond: b.bond, label: b.label })),
        };
    } catch (e) {
        if (e instanceof Unsupported) return { name: null, reason: e.message, centers: [], bonds: [] };
        return { name: null, reason: "error: " + (e as Error).message, centers: [], bonds: [] };
    }
    if (mol.bonds.some(b => b.dative)) return { name: null, reason: "coordination bond", centers: [], bonds: [] };
    return analyzeMol(mol);
}
