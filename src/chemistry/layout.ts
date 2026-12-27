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

// Drehung so nachjustieren, dass möglichst viele Bindungen auf dem 30°-Raster liegen (waagerecht, senkrecht,
// Sechsring-Winkel) – das RDKit-Layout selbst ist in sich rasterförmig, nur die Anpassung an die alte Lage verdreht es.
function snapToGrid(t: Target, pts: Atom[], P: { x: number; y: number }[], rot: number, mirror: boolean): number {
    const step = Math.PI / 6, tol = 3 * Math.PI / 180;
    const at = new Map(pts.map((a, i) => [a.id, P[i]] as [number, { x: number; y: number }]));
    const wrap = (v: number) => { const r = ((v % step) + step) % step; return r > step / 2 ? r - step : r; };
    const angs: number[] = [];
    for (const b of t.bonds) {
        const p = at.get(b.id1), q = at.get(b.id2);
        if (!p || !q) continue;
        const dy = mirror ? -(q.y - p.y) : q.y - p.y;
        angs.push(Math.atan2(dy, q.x - p.x) + rot);
    }
    let best = 0, bestScore = -1;
    for (const a of angs) {
        const d = -wrap(a);
        const score = angs.filter(x => Math.abs(wrap(x + d)) < tol).length;
        if (score > bestScore || (score === bestScore && Math.abs(d) < Math.abs(best))) { best = d; bestScore = score; }
    }
    return best;
}

// Neue Koordinaten übernehmen: Maßstab der alten Zeichnung, gleicher Mittelpunkt,
// gedreht (bzw. gespiegelt), sodass es der bisherigen Zeichnung möglichst ähnlich sieht.
// Rückgabe: die gespiegelten Ziele (deren Keile müssen getauscht werden, sonst entsteht das Enantiomer).
export function applyCoords(targets: Target[], order: number[], coords: { x: number; y: number; z: number }[], mode: "2d" | "3d", bondLength: number): Set<Target> {
    const mirrored = new Set<Target>();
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
        if (best.mirror) mirrored.add(t);
        if (mode === "2d") best.rot += snapToGrid(t, pts, P, best.rot, best.mirror);
        const c = Math.cos(best.rot), s = Math.sin(best.rot);
        pts.forEach((a, i) => {
            const p = P[i], py = best.mirror ? -p.y : p.y;
            a.x = cx + p.x * c - py * s;
            a.y = cy + p.x * s + py * c;
            if (mode === "3d") { a.z = p.z; a.orig3DX = a.x; a.orig3DY = a.y; a.orig3DZ = p.z; }
            else { delete a.z; delete a.orig3DX; delete a.orig3DY; delete a.orig3DZ; }
        });
    }
    return mirrored;
}

// --- Aufräumen (Edit → Clean up structure, Strg+Shift+K) ---
import { generate2DModelPython, relayout2DFromMolBlock } from "./rdkit-3d";
import { uiState } from "../core/ui-state";

const isLayoutBond = (b: Bond) => b.type !== 4;
const layoutElement = (a: Atom, attach: Set<number>) =>
    ATOMIC_MASS[a.element] && !a.customLabel && !attach.has(a.id) ? a.element : "*";

// Gezeichnete Ziele als MOL-Block (V2000) mit Keilen – so kennt RDKit Stereozentren und E/Z-Doppelbindungen.
// order = Atom-IDs in Blockreihenfolge.
export function layoutMolBlock(targets: Target[]): { mol: string; order: number[] } {
    const order: number[] = [], idx = new Map<number, number>();
    const atoms = targets.flatMap(t => t.atoms);
    atoms.forEach(a => { idx.set(a.id, order.length + 1); order.push(a.id); });
    const bonds = targets.flatMap(t => t.bonds).filter(b => isLayoutBond(b) && idx.has(b.id1) && idx.has(b.id2));
    const attach = new Set(bonds.filter(b => b.type === 7).map(b => b.id2));
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    const lens = bonds.map(b => Math.hypot(byId.get(b.id1)!.x - byId.get(b.id2)!.x, byId.get(b.id1)!.y - byId.get(b.id2)!.y))
        .filter(l => l > 1).sort((p, q) => p - q);
    const k = 1.5 / (lens.length ? lens[Math.floor(lens.length / 2)] : 50);
    const p3 = (v: number) => String(v).padStart(3);
    const f = (v: number) => v.toFixed(4).padStart(10);
    const out = ["", "  Chemable", ""];
    out.push(`${p3(atoms.length)}${p3(bonds.length)}  0  0  0  0  0  0  0  0999 V2000`);
    const chg: string[] = [], rad: string[] = [];
    atoms.forEach((a, i) => {
        const el = layoutElement(a, attach);
        out.push(`${f(a.x * k)}${f(-a.y * k)}${f(0)} ${el.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
        if (el === "*") return;
        if (a.charge) chg.push(`${p3(i + 1)} ${p3(a.charge)}`);
        if (a.radical) rad.push(`${p3(i + 1)} ${p3(a.radical === 2 ? 3 : 2)}`);
    });
    for (const b of bonds) {
        const order = b.type === 2 ? 2 : b.type === 3 ? 3 : 1;
        const stereo = b.type === 5 ? 1 : b.type === 6 ? 6 : 0;
        out.push(`${p3(idx.get(b.id1)!)}${p3(idx.get(b.id2)!)}${p3(order)}${p3(stereo)}`);
    }
    for (let i = 0; i < chg.length; i += 8) out.push(`M  CHG${p3(chg.slice(i, i + 8).length)} ${chg.slice(i, i + 8).join(" ")}`);
    for (let i = 0; i < rad.length; i += 8) out.push(`M  RAD${p3(rad.slice(i, i + 8).length)} ${rad.slice(i, i + 8).join(" ")}`);
    out.push("M  END");
    return { mol: out.join("\n") + "\n", order };
}

// Keile aus RDKits neuem Layout übernehmen: Stereozentren bekommen die von RDKit gewählten Keile (gleiche
// Konfiguration, passend zur neuen Lage). Keile an Atomen, die RDKit nicht als Stereozentrum sieht, bleiben.
export function applyWedges(targets: Target[], order: number[], mol: string, mirrored: Set<Target>) {
    const L = mol.split(/\r?\n/);
    const ci = L.findIndex(l => l.includes("V2000"));
    const na = parseInt(L[ci].substring(0, 3)), nb = parseInt(L[ci].substring(3, 6));
    const wedges: { a: number; b: number; type: number }[] = [];
    for (let i = 0; i < nb; i++) {
        const l = L[ci + 1 + na + i];
        const st = parseInt(l.substring(9, 12)) || 0, ord = parseInt(l.substring(6, 9));
        if (ord === 1 && (st === 1 || st === 6))
            wedges.push({ a: order[parseInt(l.substring(0, 3)) - 1], b: order[parseInt(l.substring(3, 6)) - 1], type: st === 1 ? 5 : 6 });
    }
    const centers = new Set(wedges.map(w => w.a));
    const key = (x: number, y: number) => x < y ? `${x}-${y}` : `${y}-${x}`;
    const next = new Map(wedges.map(w => [key(w.a, w.b), w]));
    for (const t of targets) for (const b of t.bonds) {
        const w = next.get(key(b.id1, b.id2));
        if (w) {
            if (b.type !== 1 && b.type !== 5 && b.type !== 6) continue;
            b.type = mirrored.has(t) ? (w.type === 5 ? 6 : 5) : w.type; b.id1 = w.a; b.id2 = w.b; delete b.bow;
        } else if ((b.type === 5 || b.type === 6) && (centers.has(b.id1) || centers.has(b.id2))) {
            b.type = 1;
        }
    }
}

export async function cleanUp(render: () => void) {
    const targets = layoutTargets();
    if (!targets.length) { alert("No structure to clean up."); return; }
    document.body.style.cursor = "wait";
    try {
        // Bevorzugt aus dem MOL-Block (Stereo bleibt erhalten); falls das scheitert, wie bisher über SMILES
        let done = false;
        try {
            const { mol: input, order } = layoutMolBlock(targets);
            const mol = await relayout2DFromMolBlock(input);
            const coords = molCoords(mol);
            if (coords.length === order.length) {
                state.saveState();
                const mirrored = applyCoords(targets, order, coords, "2d", uiState.currentBondLength);
                applyWedges(targets, order, mol, mirrored);
                done = true;
            }
        } catch (e) { console.warn("Stereo-aware clean up failed, using SMILES:", e); }
        if (!done) {
            const { smiles, order } = layoutSmiles(targets);
            const mol = await generate2DModelPython(smiles);
            state.saveState();
            applyCoords(targets, order, molCoords(mol), "2d", uiState.currentBondLength);
        }
        render();
    } catch (e) {
        alert("Clean up failed: " + (e as Error).message);
    } finally {
        document.body.style.cursor = "default";
    }
}

// --- Auf Standard-Bindungslänge skalieren (z. B. kleine Strukturen aus ChemDraw) ---
// Auswahl (Atome, Texte, Grafiken), sonst alles; Faktor = eingestellte Länge / mittlere Bindungslänge, um die Mitte.
export function scaleToBondLength(render: () => void) {
    const selA = state.getSelectedAtomIds(), selG = state.getSelectedGraphicIds();
    const all = !selA.size && !selG.size;
    const atoms = state.getAtoms().filter(a => all || selA.has(a.id));
    const ids = new Set(atoms.map(a => a.id));
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    const lens = state.getBonds().filter(b => b.type !== 4 && ids.has(b.id1) && ids.has(b.id2))
        .map(b => Math.hypot(byId.get(b.id1)!.x - byId.get(b.id2)!.x, byId.get(b.id1)!.y - byId.get(b.id2)!.y))
        .filter(l => l > 0.5).sort((p, q) => p - q);
    if (!lens.length) { alert("No bonds to measure."); return; }
    const k = uiState.currentBondLength / lens[Math.floor(lens.length / 2)];
    if (Math.abs(k - 1) < 0.01) return;
    const graphics = state.getGraphics().filter(g => all || selG.has(g.id));
    const xs = [...atoms.map(a => a.x), ...graphics.flatMap(g => [g.x1, g.x2])];
    const ys = [...atoms.map(a => a.y), ...graphics.flatMap(g => [g.y1, g.y2])];
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    state.saveState();
    for (const a of atoms) {
        a.x = cx + (a.x - cx) * k; a.y = cy + (a.y - cy) * k;
        if (a.orig3DX != null) { a.orig3DX = cx + (a.orig3DX - cx) * k; a.orig3DY = cy + (a.orig3DY! - cy) * k; a.orig3DZ = (a.orig3DZ ?? 0) * k; }
        if (a.z != null) a.z *= k;
    }
    for (const g of graphics) {
        g.x1 = cx + (g.x1 - cx) * k; g.y1 = cy + (g.y1 - cy) * k;
        g.x2 = cx + (g.x2 - cx) * k; g.y2 = cy + (g.y2 - cy) * k;
        if (g.radius != null) g.radius *= k;
    }
    render();
}
