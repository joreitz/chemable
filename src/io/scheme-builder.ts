// src/io/scheme-builder.ts
// Reaktionsschema aus einer Beschreibung (Kommandozeile "--scheme", KI-Werkzeuge): Verbindungen als SMILES oder Name,
// "+" und Pfeile mit Text darüber/darunter. RDKit liefert die 2D-Koordinaten (wie "Clean up"), Chemable setzt alles
// nebeneinander und exportiert PNG/SVG (mit Chemable-Daten, also später bearbeitbar) oder eine .chem-Zeichnung.
import { readYamlFile, firstExisting } from "./yaml";
import * as fs from "fs";
import * as path from "path";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import type { Atom, Bond, Graphic } from "../types";
import { generate2DModelPython, moleculeInfo } from "../chemistry/rdkit-3d";
import { syncStructures, getLive, renameStructure, serializeStructures, setShowNames } from "../chemistry/structures";
import { renderForOffice } from "../core/office-clipboard";
import { generateSVG } from "../export";
import { loadKnowItAll, kiaSmilesFor } from "../chemistry/knowitall-db";

const ARROWS: Record<string, string> = {
    forward: "arrow", equilibrium: "arrow_equilibrium", retro: "arrow_retro", resonance: "arrow_resonance", dashed: "arrow_dashed",
};
// Freundliche Stilnamen -> Felder in uiState
const STYLE_MAP: Record<string, string> = {
    fontSize: "currentFontSize", bondLength: "currentBondLength", lineWidth: "globalLineWidth",
    bondSpacing: "globalBondSpacing", font: "globalFontFamily", color: "globalColor",
};

export interface CompoundReport { item: number; name?: string; label?: string; smiles: string; formula?: string; mw?: number; source: string }
export interface SchemeResult {
    ok: boolean; errors: string[]; warnings: string[];
    compounds: CompoundReport[];
    widthMm?: number; heightMm?: number;
    outputs: Record<string, string>;          // png: base64, svg/chem: Text
}

type Lines = string | string[] | undefined;
const lines = (v: Lines) => (Array.isArray(v) ? v : v ? String(v).split("\n") : []).map(s => s.trim()).filter(Boolean);

interface Frag { atoms: Atom[]; bonds: Bond[]; minX: number; maxX: number; minY: number; maxY: number; parts: number }

// --- MOL-Block (V2000) von RDKit -> Atome und Bindungen in Chemable-Maßstab, Mittelpunkt (0, 0)
export function fragFromMol(mol: string, bondLength: number, fontSize: number): Frag {
    const L = mol.split(/\r?\n/);
    const ci = L.findIndex(l => l.includes("V2000"));
    if (ci < 0) throw new Error("RDKit returned no V2000 block");
    const na = parseInt(L[ci].substring(0, 3)), nb = parseInt(L[ci].substring(3, 6));
    const raw: { x: number; y: number; el: string; charge: number; radical: number }[] = [];
    for (let i = 0; i < na; i++) {
        const l = L[ci + 1 + i];
        const old = parseInt(l.substring(36, 39)) || 0;            // alte Ladungs-Codes, falls kein "M  CHG"
        raw.push({ x: parseFloat(l.substring(0, 10)), y: parseFloat(l.substring(10, 20)), el: l.substring(31, 34).trim(),
                   charge: old ? 4 - old : 0, radical: 0 });
    }
    const rb: { a: number; b: number; order: number; stereo: number }[] = [];
    for (let i = 0; i < nb; i++) {
        const l = L[ci + 1 + na + i];
        rb.push({ a: parseInt(l.substring(0, 3)) - 1, b: parseInt(l.substring(3, 6)) - 1,
                  order: parseInt(l.substring(6, 9)), stereo: parseInt(l.substring(9, 12)) || 0 });
    }
    for (const l of L.slice(ci + 1 + na + nb)) {
        const t = l.trim().split(/\s+/);
        if (t[0] !== "M" || (t[1] !== "CHG" && t[1] !== "RAD")) continue;
        if (t[1] === "CHG") raw.forEach(r => { r.charge = 0; });
        for (let k = 3; k + 1 < t.length; k += 2) {
            const r = raw[parseInt(t[k]) - 1], v = parseInt(t[k + 1]);
            if (!r) continue;
            if (t[1] === "CHG") r.charge = v; else r.radical = v === 2 ? 1 : 2;   // Dublett: ein Punkt, sonst zwei
        }
    }
    // Maßstab: mittlere RDKit-Bindungslänge -> Chemable-Bindungslänge
    const lens = rb.map(b => Math.hypot(raw[b.a].x - raw[b.b].x, raw[b.a].y - raw[b.b].y)).filter(d => d > 1e-6).sort((p, q) => p - q);
    const f = lens.length ? bondLength / lens[Math.floor(lens.length / 2)] : 1;
    const cx = (Math.min(...raw.map(r => r.x)) + Math.max(...raw.map(r => r.x))) / 2;
    const cy = (Math.min(...raw.map(r => r.y)) + Math.max(...raw.map(r => r.y))) / 2;
    const ids = raw.map(() => state.getNextId());
    const atoms: Atom[] = raw.map((r, i) => {
        const a: Atom = { id: ids[i], element: r.el, x: (r.x - cx) * f, y: -(r.y - cy) * f };
        if (r.el === "*" || r.el === "R#" || r.el === "R") { a.element = "C"; a.customLabel = "R"; }
        if (r.charge) a.charge = r.charge;
        if (r.radical) (a as any).radical = r.radical;
        return a;
    });
    const bonds: Bond[] = rb.map(b => ({
        id1: ids[b.a], id2: ids[b.b],
        type: b.order === 2 ? 2 : b.order === 3 ? 3 : b.order === 9 ? 8 : b.stereo === 1 ? 5 : b.stereo === 6 ? 6 : 1,   // 9 = dativ → Koordination
    }));
    // Mehrere Teile (Salze, "[NH4+].[Cl-]"): RDKit legt sie oft übereinander -> nebeneinander, Reihenfolge wie im SMILES
    const parts = components(atoms, bonds);
    if (parts.length > 1) {
        let x = 0;
        for (const part of parts) {
            const b = boundsOf(part, bonds, fontSize);
            const dx = x - b.minX, dy = -(b.minY + b.maxY) / 2;
            for (const a of part) { a.x += dx; a.y += dy; }
            x = b.maxX + dx + 6;            // Ionen dicht beieinander
        }
    }
    return { atoms, bonds, ...boundsOf(atoms, bonds, fontSize), parts: parts.length };
}

// Zusammenhängende Teile, sortiert nach dem ersten Atom (= Reihenfolge im SMILES)
function components(atoms: Atom[], bonds: Bond[]): Atom[][] {
    const adj = new Map<number, number[]>(atoms.map(a => [a.id, []] as [number, number[]]));
    for (const b of bonds) { adj.get(b.id1)?.push(b.id2); adj.get(b.id2)?.push(b.id1); }
    const byId = new Map(atoms.map(a => [a.id, a] as [number, Atom]));
    const seen = new Set<number>(), out: Atom[][] = [];
    for (const a of atoms) {
        if (seen.has(a.id)) continue;
        const part: Atom[] = [], stack = [a.id];
        seen.add(a.id);
        while (stack.length) {
            const id = stack.pop()!; part.push(byId.get(id)!);
            for (const n of adj.get(id) ?? []) if (!seen.has(n)) { seen.add(n); stack.push(n); }
        }
        out.push(part);
    }
    return out;
}

// Ausdehnung wie beim Export (Atomlabels, implizite H, Ladungen, Radikale), ohne zusätzlichen Rand
function boundsOf(atoms: Atom[], bonds: Bond[], fontSize: number) {
    const ids = new Set(atoms.map(a => a.id));
    let b = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    generateSVG(atoms, bonds.filter(x => ids.has(x.id1) && ids.has(x.id2)), new Set(), fontSize,
                { labels: false, graphics: false, padding: 2, onBounds: r => { b = r; } });
    return b;
}

export async function smilesForName(name: string): Promise<{ smiles: string; source: string }> {
    await loadKnowItAll();
    const local = kiaSmilesFor(name);
    if (local) return { smiles: local, source: "knowitall" };
    let lastErr = "";
    for (const prop of ["SMILES", "IsomericSMILES", "CanonicalSMILES"]) {
        try {
            const r = await fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(name)}/property/${prop}/TXT`);
            if (r.status === 404) throw new Error("not found on PubChem");
            if (!r.ok) { lastErr = "PubChem HTTP " + r.status; continue; }
            const smi = (await r.text()).trim().split(/\r?\n/)[0].trim();
            if (smi) return { smiles: smi, source: "pubchem" };
        } catch (e) { lastErr = (e as Error).message; if (lastErr.includes("not found")) break; }
    }
    throw new Error(`no structure found for the name "${name}" (${lastErr || "no result"}); give "smiles" instead`);
}

// RDKit-Meldung ohne Befehlszeile, Zeitstempel und Wiederholungen, z. B. "extra open parentheses …; check for mistakes around position 5"
function engineMessage(e: unknown): string {
    const raw = String((e as Error)?.message ?? e);
    const parts = raw.split(/\[\d\d:\d\d:\d\d\]/).slice(1)
        .map(p => p.replace(/\s+/g, " ").trim().replace(/^SMILES Parse Error:\s*/, "").replace(/\s*ERROR:.*$/, "").replace(/:$/, ""))
        .filter(p => p && !/^Failed parsing SMILES|^[A-Za-z0-9@+\-\[\]()=#$\\/%.*:]+$|^~*\^$/.test(p));
    return [...new Set(parts)].join("; ") || raw.replace(/^Python 2D Fehler:\s*/, "").split("\n")[0].slice(0, 200);
}

function applyStyle(style: Record<string, unknown> | undefined) {
    if (!style) return;
    for (const [k, v] of Object.entries(style)) {
        const field = STYLE_MAP[k] ?? k;
        if (v !== undefined && typeof v === typeof (uiState as any)[field]) (uiState as any)[field] = v;
    }
}

// spec: Beschreibung (siehe --scheme-help), kinds: gewünschte Ausgaben ("png", "svg", "chem"),
// userStyle: gespeicherter Stil des Nutzers (style.yaml), wird von spec.style überschrieben
export async function runScheme(spec: any, kinds: string[], userStyle?: Record<string, unknown>): Promise<SchemeResult> {
    const res: SchemeResult = { ok: false, errors: [], warnings: [], compounds: [], outputs: {} };
    const items: any[] = Array.isArray(spec) ? spec : spec?.items;
    if (!Array.isArray(items) || !items.length) { res.errors.push('"items" must be a non-empty list'); return res; }

    applyStyle(userStyle);
    applyStyle(spec.style);
    if (typeof spec.transparent === "boolean") uiState.exportTransparent = spec.transparent;
    setShowNames(spec.names !== false);
    const fsz = uiState.currentFontSize, bl = uiState.currentBondLength;

    // 1. Einträge prüfen und Verbindungen auflösen (RDKit parallel)
    type Entry = { kind: "compound"; i: number; name?: string; label?: string; smiles: string; source: string }
               | { kind: "plus"; i: number } | { kind: "arrow"; i: number; type: string; above: string[]; below: string[] };
    const entries: Entry[] = [];
    for (let i = 0; i < items.length; i++) {
        const it = items[i], at = `items[${i}]`;
        if (it === "+" || it?.plus) entries.push({ kind: "plus", i });
        else if (it === "->" || it === "→" || (it && typeof it === "object" && "arrow" in it)) {
            const t = typeof it === "object" && typeof it.arrow === "string" ? it.arrow : "forward";
            if (!ARROWS[t]) { res.errors.push(`${at}: unknown arrow "${t}" (use ${Object.keys(ARROWS).join(", ")})`); continue; }
            entries.push({ kind: "arrow", i, type: ARROWS[t], above: lines(it.above), below: lines(it.below) });
        } else if (typeof it === "string" || (it && typeof it === "object" && (it.smiles || it.name))) {
            const o = typeof it === "string" ? { smiles: it } : it;
            entries.push({ kind: "compound", i, name: o.name ? String(o.name) : undefined, label: o.label != null ? String(o.label) : undefined,
                           smiles: o.smiles ? String(o.smiles).trim() : "", source: o.smiles ? "smiles" : "" });
        } else res.errors.push(`${at}: expected a compound {"smiles": …} or {"name": …}, "+", or an arrow {"arrow": "forward", …}`);
    }
    if (res.errors.length) return res;

    const compounds = entries.filter(e => e.kind === "compound") as Extract<Entry, { kind: "compound" }>[];
    const frags = new Map<number, Frag>();
    await Promise.all(compounds.map(async c => {
        const at = `items[${c.i}]`;
        try {
            if (!c.smiles) { const r = await smilesForName(c.name!); c.smiles = r.smiles; c.source = r.source; }
        } catch (e) { res.errors.push(`${at}: ${(e as Error).message}`); return; }
        try {
            const [mol, info] = await Promise.all([generate2DModelPython(c.smiles), moleculeInfo(c.smiles).catch(() => null)]);
            frags.set(c.i, fragFromMol(mol, bl, fsz));
            res.compounds.push({ item: c.i, name: c.name, label: c.label, smiles: info?.smiles ?? c.smiles,
                                 formula: info?.formula, mw: info?.mw, source: c.source });
        } catch (e) {
            const msg = engineMessage(e);
            res.errors.push(`${at}: invalid SMILES "${c.smiles}"${msg ? ` (${msg})` : ""}`);
        }
    }));
    res.compounds.sort((a, b) => a.item - b.item);
    if (res.errors.length) return res;

    // 2. Von links nach rechts setzen, alles auf einer Mittellinie (y = 0).
    //    Abstände ab den gemessenen Grenzen; Namen und Nummern verbreitern die Spalte.
    const atoms: Atom[] = [], bonds: Bond[] = [], graphics: Graphic[] = [];
    const family = uiState.globalFontFamily || "Arial";
    const ctx = document.createElement("canvas").getContext("2d")!;
    const textW = (t: string, font: string) => { ctx.font = font; return ctx.measureText(t).width; };
    const bold = `bold ${fsz}px ${family}`, nameFont = `${fsz * 0.8}px ${family}`;   // wie draw.ts (Namen: 0,8 × Schrift)
    const showNames = spec.names !== false;
    const lh = fsz * 1.15;
    const look = { color: uiState.globalColor, lineWidth: uiState.globalLineWidth };
    const addText = (label: string, x: number, y: number) => atoms.push({ id: state.getNextId(), element: "TEXT", customLabel: label, x, y } as Atom);
    const named: { atomId: number; name: string }[] = [];
    const labels: { x: number; y: number; label: string }[] = [];
    let x = 0, prev: Entry["kind"] | null = null;
    for (const e of entries) {
        if (e.kind === "compound") {
            const fr = frags.get(e.i)!;
            if (prev === "compound") x += 50;
            const sw = fr.maxX - fr.minX;
            const col = Math.max(sw, showNames && e.name ? textW(e.name, nameFont) + 8 : 0, e.label ? textW(e.label, bold) + 8 : 0);
            const dx = x + (col - sw) / 2 - fr.minX, dy = -(fr.minY + fr.maxY) / 2;
            for (const a of fr.atoms) { a.x += dx; a.y += dy; atoms.push(a); }
            bonds.push(...fr.bonds);
            if (e.name) {
                // Salz o. Ä.: der größte Teil trägt den Namen
                const main = components(fr.atoms, fr.bonds).sort((p, q) => q.length - p.length)[0];
                named.push({ atomId: main[0].id, name: e.name });
                if (fr.parts > 1) res.warnings.push(`items[${e.i}]: ${fr.parts} fragments; the name "${e.name}" is attached to the largest one`);
            }
            if (e.label) {
                const xs = fr.atoms.map(a => a.x), maxY = Math.max(...fr.atoms.map(a => a.y));
                labels.push({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: maxY + fsz * 1.5 + (showNames && e.name ? lh : 0), label: e.label });
            }
            x += col;
        } else if (e.kind === "plus") {
            const cx = x + 30;            // Pluszeichen 18 breit: je ~20 Luft
            graphics.push({ id: state.getNextId(), kind: "plus", x1: cx, y1: 0, x2: cx, y2: 0, ...look } as Graphic);
            x = cx + 30;
        } else {
            const L = Math.max(110, ...[...e.above, ...e.below].map(l => textW(l, bold) + 40));
            const x1 = x + 24, x2 = x1 + L, cx = (x1 + x2) / 2;
            // Doppelpfeile (Gleichgewicht, Retro) sind breiter: Text etwas weiter weg
            const off = fsz * 0.95 + (e.type === "arrow_equilibrium" || e.type === "arrow_retro" ? 6 : 0);
            graphics.push({ id: state.getNextId(), kind: e.type, x1, y1: 0, x2, y2: 0, bow: 0, ...look } as Graphic);
            e.above.forEach((l, k) => addText(l, cx, -off - (e.above.length - 1 - k) * lh));
            e.below.forEach((l, k) => addText(l, cx, off + k * lh));
            x = x2 + 24;
        }
        prev = e.kind;
    }
    // Nummern (1, 2a …) unter die Struktur, unter den Namen, falls einer angezeigt wird
    for (const l of labels) addText(l.label, l.x, l.y);

    // Farbe direkt an Atome und Bindungen: der Export zeichnet sonst schwarz (globale Farbe gilt dort nicht)
    const col = (uiState.globalColor || "").toLowerCase();
    if (col && col !== "#000000" && col !== "#000" && col !== "black") {
        for (const a of atoms) a.color = uiState.globalColor;
        for (const b of bonds) b.color = uiState.globalColor;
    }
    state.setAtoms(atoms); state.setBonds(bonds); state.setGraphics(graphics);
    state.clearSelection();
    syncStructures();
    for (const n of named) {
        const s = getLive().find(st => st.atomIds.includes(n.atomId));
        if (s) renameStructure(s.id, n.name);
    }

    // 3. Ausgaben
    for (const k of kinds) {
        if (k === "chem") {
            res.outputs.chem = JSON.stringify({ version: 2, atoms: state.getAtoms(), bonds: state.getBonds(),
                                                graphics: state.getGraphics(), structures: serializeStructures() });
        } else if (k === "png" || k === "svg") {
            const r = await renderForOffice({ all: true });
            if (!r) { res.errors.push("nothing to render"); return res; }
            res.widthMm = Math.round(r.widthMm * 10) / 10; res.heightMm = Math.round(r.heightMm * 10) / 10;
            if (k === "png") res.outputs.png = r.png.toString("base64"); else res.outputs.svg = r.svg;
        } else res.errors.push(`unknown output type "${k}" (use .png, .svg or .chem)`);
    }
    res.ok = !res.errors.length;
    return res;
}

// Gespeicherten Stil des Nutzers lesen (wird beim Speichern des Stils in Chemable geschrieben)
export function readUserStyle(userData: string): Record<string, unknown> | undefined {
    const f = firstExisting(path.join(userData, "style.yaml"), path.join(userData, "style.json"));
    try { return f ? readYamlFile(f) ?? undefined : undefined; } catch { return undefined; }
}
