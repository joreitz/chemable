// src/chemistry/layout.ts
// Aufräumen (2D) und 3D-Struktur für einzelne Moleküle: RDKit berechnet Koordinaten, Chemable übernimmt nur die
// Positionen der vorhandenen Atome – Namen, Beschriftungen, Ladungen, Pfeile und Texte bleiben unverändert.
import { Atom, Bond } from "../types";
import { state } from "../state";
import { generateSmiles } from "../smiles";
import { getLive, syncStructures } from "./structures";
import { ATOMIC_MASS } from "./formula";

export interface Target { atoms: Atom[]; bonds: Bond[] }

// Ausgewählte Moleküle, sonst alle
export function layoutTargets(): Target[] {
    const atoms = state.getAtoms(), bonds = state.getBonds(), sel = state.getSelectedAtomIds();
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    syncStructures();                          // Molekülgrenzen auf den aktuellen Stand bringen
    return getLive()
        .filter(s => !sel.size || s.atomIds.some(id => sel.has(id)))
        .map(s => {
            const ids = new Set(s.atomIds);
            return { atoms: s.atomIds.map(id => byId.get(id)!).filter(Boolean),
                     bonds: bonds.filter(b => ids.has(b.id1) && ids.has(b.id2) && b.type !== 4) };
        })
        .filter(t => t.atoms.length);
}

// SMILES aller Ziele ("."-getrennt) und die Atom-IDs in RDKit-Reihenfolge.
// Beschriftete Atome (OTBS, CO2Me, R …) werden für das Layout zu "*" – nur die Verknüpfung zählt.
export function layoutSmiles(targets: Target[]): { smiles: string; order: number[] } {
    const order: number[] = [];
    const parts = targets.map(t => {
        const copy = t.atoms.map(a => ATOMIC_MASS[a.element] && !a.customLabel ? { ...a }
            : { ...a, element: "*", customLabel: undefined, charge: 0, radical: undefined, lonePairs: undefined });
        return generateSmiles(copy, t.bonds, order);
    });
    return { smiles: parts.join("."), order };
}

// Koordinaten aus einem MOL-Block (V2000)
export function molCoords(mol: string): { x: number; y: number; z: number }[] {
    const lines = mol.split(/\r?\n/);
    const ci = lines.findIndex(l => l.includes("V2000"));
    if (ci < 0) throw new Error("Unexpected structure format from RDKit (no V2000 block).");
    const n = parseInt(lines[ci].substring(0, 3));
    const out = [];
    for (let i = 0; i < n; i++) {
        const l = lines[ci + 1 + i];
        out.push({ x: parseFloat(l.substring(0, 10)), y: parseFloat(l.substring(10, 20)), z: parseFloat(l.substring(20, 30)) });
    }
    return out;
}

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / (v.length || 1);

// Neue Koordinaten übernehmen: Maßstab der alten Zeichnung, gleicher Mittelpunkt,
// gedreht (bzw. gespiegelt), sodass es der bisherigen Zeichnung möglichst ähnlich sieht.
export function applyCoords(targets: Target[], order: number[], coords: { x: number; y: number; z: number }[], mode: "2d" | "3d", bondLength: number) {
    const pos = new Map<number, { x: number; y: number; z: number }>();
    order.forEach((id, i) => { if (coords[i]) pos.set(id, coords[i]); });
    for (const t of targets) {
        const pts = t.atoms.filter(a => pos.has(a.id));
        if (!pts.length) continue;
        // Maßstab: bisherige Bindungslänge dieses Moleküls (sonst die eingestellte)
        const byId = new Map(t.atoms.map(a => [a.id, a] as [number, Atom]));
        const oldLen = mean(t.bonds.map(b => Math.hypot(byId.get(b.id1)!.x - byId.get(b.id2)!.x, byId.get(b.id1)!.y - byId.get(b.id2)!.y)).filter(l => l > 1));
        const newLen = mean(t.bonds.map(b => { const p = pos.get(b.id1), q = pos.get(b.id2); return p && q ? Math.hypot(p.x - q.x, p.y - q.y, mode === "3d" ? p.z - q.z : 0) : 0; }).filter(l => l > 0));
        const k = (oldLen > 1 ? oldLen : bondLength) / (newLen || 1.5);
        const cx = mean(pts.map(a => a.x)), cy = mean(pts.map(a => a.y));
        const mx = mean(pts.map(a => pos.get(a.id)!.x)), my = mean(pts.map(a => pos.get(a.id)!.y)), mz = mean(pts.map(a => pos.get(a.id)!.z));
        // RDKit: y nach oben, Canvas: y nach unten
        const P = pts.map(a => { const p = pos.get(a.id)!; return { x: (p.x - mx) * k, y: -(p.y - my) * k, z: -(p.z - mz) * k }; });
        const Q = pts.map(a => ({ x: a.x - cx, y: a.y - cy }));
        let best = { err: Infinity, rot: 0, mirror: false };
        if (mode === "2d") {
            for (const mirror of [false, true]) {
                const Pm = P.map(p => ({ x: p.x, y: mirror ? -p.y : p.y }));
                let sxx = 0, sxy = 0;
                Pm.forEach((p, i) => { sxx += p.x * Q[i].x + p.y * Q[i].y; sxy += p.x * Q[i].y - p.y * Q[i].x; });
                const rot = Math.atan2(sxy, sxx), c = Math.cos(rot), s = Math.sin(rot);
                const err = Pm.reduce((e, p, i) => e + (p.x * c - p.y * s - Q[i].x) ** 2 + (p.x * s + p.y * c - Q[i].y) ** 2, 0);
                if (err < best.err) best = { err, rot, mirror };
            }
        }
        const c = Math.cos(best.rot), s = Math.sin(best.rot);
        pts.forEach((a, i) => {
            const p = P[i], py = best.mirror ? -p.y : p.y;
            a.x = cx + p.x * c - py * s;
            a.y = cy + p.x * s + py * c;
            if (mode === "3d") { a.z = p.z; a.orig3DX = a.x; a.orig3DY = a.y; a.orig3DZ = p.z; }
            else { delete a.z; delete a.orig3DX; delete a.orig3DY; delete a.orig3DZ; }
        });
    }
}

// --- Aufräumen (Edit → Clean up structure, Strg+Shift+K) ---
import { generate2DModelPython } from "./rdkit-3d";
import { uiState } from "../core/ui-state";

export async function cleanUp(render: () => void) {
    const targets = layoutTargets();
    if (!targets.length) { alert("No structure to clean up."); return; }
    const { smiles, order } = layoutSmiles(targets);
    document.body.style.cursor = "wait";
    try {
        const mol = await generate2DModelPython(smiles);
        state.saveState();
        applyCoords(targets, order, molCoords(mol), "2d", uiState.currentBondLength);
        render();
    } catch (e) {
        alert("Clean up failed: " + (e as Error).message);
    } finally {
        document.body.style.cursor = "default";
    }
}
