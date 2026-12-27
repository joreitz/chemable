// src/chemistry/residues.ts
// Eigene Reste (OTf, BArF …): je eine .chem-Datei im Ordner <Benutzerdaten>/residues.
// Dateiname = Name(n) des Rests, die Zeichnung enthält genau eine Anknüpfungsbindung (Typ 7, Wellenende).
// Die Zusammensetzung wird aus der Zeichnung berechnet und gilt für Labels in allen Dokumenten.
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer } from "electron";
import { Atom, Bond } from "../types";
import { formulaOf, setUserAbbreviations, Counts, ATOMIC_MASS } from "./formula";
import { ATTACH_BOND } from "../geometry";
import type { TemplateData } from "../templates";

export interface Residue {
    names: string[]; file: string; counts: Counts; formula: string; mw: number | null;
    ligand?: boolean;                      // koordiniert (COD, PPh3): Anknüpfungsatom behält sein H, Bindung = Koordination
    atoms: Atom[]; bonds: Bond[];          // Zeichnung des Rests ohne Anknüpfungsbindung, Anknüpfungsatom zuerst
}

let dir: string | null = null;
let residues: Residue[] = [];
const listeners: (() => void)[] = [];
export const onResiduesChanged = (fn: () => void) => { listeners.push(fn); };
export const getResidues = () => residues;
export const residuesDir = () => dir;

const README = `Chemable residues
=================
Each .chem file in this folder defines one residue (substituent), e.g. "OTf.chem".
Labels in any drawing that use the name (OTf, CH2OTf, ...) then get the correct formula and molar mass.

- File name = name of the residue. Several names: "OTf, TfO.chem".
  A reversed name (OTf <-> TfO) is added automatically.
- The drawing needs exactly one attachment bond (tool "Attach"): its wavy end marks where the residue is attached.
- Create: draw the residue in Chemable, select it, right-click -> "Save as residue...".
- Ligands (COD, PPh3): tick "Ligand" when saving. They keep all their hydrogens and attach
  with a coordination bond (dashed). In the file: "ligand": true.
- Edit: open the file in Chemable and save it. Delete: delete the file.
Changes are picked up automatically.
`;

type Analysis = { ok: true; counts: Counts; formula: string; mw: number | null; attach: Atom; atoms: Atom[]; bonds: Bond[] } | { ok: false; msg: string };

// Rest aus einer Zeichnung bestimmen: Teil, der an der einen Anknüpfungsbindung hängt
export function analyzeResidue(atoms: Atom[], bonds: Bond[], ligand = false): Analysis {
    const ids = new Set(atoms.map(a => a.id));
    const att = bonds.filter(b => b.type === ATTACH_BOND && ids.has(b.id1) && ids.has(b.id2));
    if (!att.length) return { ok: false, msg: "Mark the attachment point first: draw one bond with the Attach ≀ tool from the atom that binds." };
    if (att.length > 1) return { ok: false, msg: "A residue can have only one attachment point (Attach ≀ bond)." };
    const stub = att[0].id2, start = att[0].id1;
    const seen = new Set([start]), queue = [start];
    while (queue.length) {
        const cur = queue.pop()!;
        for (const b of bonds) {
            if (b.type === 4 || b === att[0]) continue;
            const o = b.id1 === cur ? b.id2 : b.id2 === cur ? b.id1 : null;
            if (o == null || o === stub || seen.has(o) || !ids.has(o)) continue;
            seen.add(o); queue.push(o);
        }
    }
    const comp = atoms.filter(a => seen.has(a.id) && a.element !== "TEXT");
    const cb = bonds.filter(b => (seen.has(b.id1) && seen.has(b.id2)) || b === att[0]);
    // Ligand: die Anknüpfung kostet kein H (COD = C8H12, nicht C8H11)
    const fi = formulaOf(comp, ligand ? cb.filter(b => b !== att[0]) : cb);
    if (fi.unknown.length) return { ok: false, msg: `Parts without a fixed composition: ${[...new Set(fi.unknown)].join(", ")}` };
    const attach = atoms.find(a => a.id === start)!;
    return { ok: true, counts: fi.counts, formula: fi.formula, mw: fi.mw, attach,
             atoms: [attach, ...comp.filter(a => a !== attach)], bonds: cb.filter(b => b !== att[0] && b.type !== 4) };
}

// "TfO" mit Anknüpfung an O -> auch "OTf" (die Zusammensetzung ist in beiden Richtungen gleich)
function withReversed(names: string[], attachEl: string): string[] {
    const out = [...names];
    for (const n of names) {
        if (n.length > attachEl.length && n.endsWith(attachEl)) out.push(attachEl + n.slice(0, -attachEl.length));
        else if (n.length > attachEl.length && n.startsWith(attachEl) && /^[A-Z]/.test(n.slice(attachEl.length))) out.push(n.slice(attachEl.length) + attachEl);
    }
    return [...new Set(out)];
}

export function validName(n: string): string | null {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(n)) return `"${n}": use letters and digits only (e.g. OTf, BArF4).`;
    if (ATOMIC_MASS[n]) return `"${n}" is an element symbol.`;
    return null;
}

function load() {
    if (!dir) return;
    const list: Residue[] = [], map: Record<string, Counts> = {};
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith(".chem")).sort(); } catch { /* Ordner fehlt */ }
    for (const f of files) {
        try {
            const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
            const r = analyzeResidue(d.atoms ?? [], d.bonds ?? [], !!d.ligand);
            if (!r.ok) { console.warn(`Residue ${f}: ${r.msg}`); continue; }
            const base = f.replace(/\.chem$/i, "").split(",").map(s => s.trim()).filter(n => n && !validName(n));
            if (!base.length) continue;
            const names = withReversed(base, r.attach.element);
            list.push({ names, file: path.join(dir, f), counts: r.counts, formula: r.formula, mw: r.mw, atoms: r.atoms, bonds: r.bonds, ligand: !!d.ligand });
            for (const n of names) map[n] = r.counts;
        } catch (e) { console.warn(`Residue ${f}: ${(e as Error).message}`); }
    }
    residues = list;
    setUserAbbreviations(map);
    listeners.forEach(fn => fn());
}

export async function initResidues() {
    try {
        const base: string = await ipcRenderer.invoke("get-user-data-path");
        dir = path.join(base, "residues");
        fs.mkdirSync(dir, { recursive: true });
        const readme = path.join(dir, "README.txt");
        if (!fs.existsSync(readme)) fs.writeFileSync(readme, README, "utf8");
    } catch (e) { console.warn("Residues folder unavailable:", e); return; }
    load();
    let t: ReturnType<typeof setTimeout> | undefined;
    try { fs.watch(dir, () => { clearTimeout(t); t = setTimeout(load, 300); }); } catch { /* ohne Beobachtung */ }
}

export function saveResidue(names: string[], atoms: Atom[], bonds: Bond[], ligand = false): { ok: boolean; msg: string } {
    if (!dir) return { ok: false, msg: "The residues folder is not available." };
    const r = analyzeResidue(atoms, bonds, ligand);
    if (!r.ok) return r;
    const bad = names.map(validName).find(Boolean);
    if (bad) return { ok: false, msg: bad };
    if (!names.length) return { ok: false, msg: "Enter a name, e.g. OTf." };
    const file = path.join(dir, names.join(", ") + ".chem");
    // Alte Datei mit demselben Hauptnamen ersetzen
    for (const old of residues) if (old.names.some(n => names.includes(n)) && old.file !== file) {
        try { fs.unlinkSync(old.file); } catch { /* ignore */ }
    }
    const ids = new Set(atoms.map(a => a.id));
    const minX = Math.min(...atoms.map(a => a.x)), minY = Math.min(...atoms.map(a => a.y));
    const data = {
        version: 2,
        atoms: atoms.map(a => ({ ...a, x: a.x - minX + 80, y: a.y - minY + 80, mol: undefined })),
        bonds: bonds.filter(b => ids.has(b.id1) && ids.has(b.id2)),
        graphics: [],
        ...(ligand ? { ligand: true } : {}),
    };
    fs.writeFileSync(file, JSON.stringify(data), "utf8");
    load();
    return { ok: true, msg: `Saved ${path.basename(file)}` };
}

export const openResiduesFolder = () => { if (dir) ipcRenderer.invoke("open-path", dir); };

// Rest als Vorlage: gezeichnete Struktur, angehängt über das Anknüpfungsatom (erstes Atom)
export function residueTemplate(r: Residue): TemplateData {
    const ids = new Map(r.atoms.map((a, i) => [a.id, i + 1] as [number, number]));
    const lens = r.bonds.map(b => {
        const p = r.atoms.find(a => a.id === b.id1)!, q = r.atoms.find(a => a.id === b.id2)!;
        return Math.hypot(p.x - q.x, p.y - q.y);
    }).filter(l => l > 1).sort((x, y) => x - y);
    const cx = r.atoms.reduce((t, a) => t + a.x, 0) / r.atoms.length, cy = r.atoms.reduce((t, a) => t + a.y, 0) / r.atoms.length;
    return {
        atoms: r.atoms.map(a => ({ id: ids.get(a.id)!, element: a.element, x: a.x - cx, y: a.y - cy,
                                   charge: a.charge, customLabel: a.customLabel })),
        bonds: r.bonds.map(b => ({ id1: ids.get(b.id1)!, id2: ids.get(b.id2)!, type: b.type })),
        refLen: lens.length ? lens[Math.floor(lens.length / 2)] : 60,
        attachType: r.ligand ? 8 : 1,
    };
}

// Rest als Abkürzung: ein beschriftetes Atom (zählt in Summenformel und Molmasse)
export const labelTemplate = (name: string): TemplateData =>
    ({ atoms: [{ id: 1, element: "R", x: 0, y: 0, customLabel: name }], bonds: [] });
