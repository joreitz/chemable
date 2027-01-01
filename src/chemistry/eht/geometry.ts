// src/chemistry/eht/geometry.ts
// Geometrien für die EHT-Rechnung: aus der Zeichnung (RDKit) oder aus einer XYZ-Datei.
import { Atom, Bond } from "../../types";
import { buildMol } from "../iupac/graph";
import { isHFreeMetal } from "../../chemistry";
import { geometryFromGraph } from "../rdkit-3d";
import type { EhtAtom } from "./index";

export interface EhtGeometry { atoms: EhtAtom[]; source: string }

// Molekülgraph einer gezeichneten Struktur für engine_3d.py; Beschriftungen (OMe, Ph …) sind aufgelöst
export function drawingGraph(atoms: Atom[], bonds: Bond[]) {
    const g = buildMol(atoms, bonds, true);
    if ("error" in g) throw new Error(REASONS[g.error] ?? `Cannot read the drawing: ${g.error}. Draw it out or use an XYZ file.`);
    const { mol } = g;
    // RDKit rät bei Komplexen nur (Pd–P 2,0 Å, η-Liganden gar nicht): lieber keine Orbitale als falsche
    if (mol.atoms.some(a => isHFreeMetal(a.el)))
        throw new Error("Metal complexes need a real 3D geometry. Load an XYZ file (xtb, ORCA, crystal structure).");
    const lens = mol.bonds.map(b => Math.hypot(mol.atoms[b.a].x - mol.atoms[b.b].x, mol.atoms[b.a].y - mol.atoms[b.b].y))
        .filter(l => l > 1).sort((p, q) => p - q);
    const k = 1.5 / (lens[lens.length >> 1] ?? 50);
    const out = mol.atoms.map(a => ({ el: a.el, h: a.h - a.hpos.length, charge: a.charge, radical: a.radical, x: a.x * k, y: a.y * k }));
    // Bindung: [a, b, Ordnung (0 = koordinativ, a ist der Donor), Keil von a aus]
    const bs = mol.bonds.map(b => {
        const [a, c] = b.z && b.from === b.b ? [b.b, b.a] : [b.a, b.b];
        return [a, c, b.dative ? 0 : b.order, b.dative ? 0 : b.z];
    });
    // gezeichnete H als eigene Atome, damit ihr Keil zählt
    mol.atoms.forEach((a, i) => a.hpos.forEach(h => {
        out.push({ el: "H", h: 0, charge: 0, radical: 0, x: h.x * k, y: h.y * k });
        bs.push([i, out.length - 1, 1, h.z]);
    }));
    return { atoms: out, bonds: bs };
}
const REASONS: Record<string, string> = {
    "attachment point": "The structure has an open attachment point.",
    hydrogen: "Bridging or free hydrogens cannot be read from the drawing. Use an XYZ file.",
};

export async function geometryFromDrawing(atoms: Atom[], bonds: Bond[]): Promise<EhtGeometry> {
    const g = await geometryFromGraph(drawingGraph(atoms, bonds));
    return { atoms: g.atoms.map(([el, x, y, z]) => ({ el, x, y, z })), source: g.method ? `RDKit, ${g.method}` : "RDKit" };
}

export function geometryFromXyz(text: string, name: string): EhtGeometry {
    const lines = text.split(/\r?\n/), n = parseInt(lines[0], 10);
    if (!(n > 0)) throw new Error("Not an XYZ file: the first line must be the number of atoms.");
    const atoms = Array.from({ length: n }, (_, i): EhtAtom => {
        const t = (lines[i + 2] ?? "").trim().split(/\s+/), [x, y, z] = t.slice(1, 4).map(Number);
        if (!/^[A-Za-z]{1,2}$/.test(t[0]) || ![x, y, z].every(Number.isFinite)) throw new Error(`XYZ file: line ${i + 3} is not an atom.`);
        return { el: t[0][0].toUpperCase() + t[0].slice(1).toLowerCase(), x, y, z };
    });
    return { atoms, source: name };
}
