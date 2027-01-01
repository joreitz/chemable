// src/io/project.ts
// Projektordner wie in VS Code: Ein Ordner mit Zeichnungen (.chem), ChemDraw-Dateien (.cdxml) und später
// Ansatztabellen (.chemtable). Chemable merkt sich Ordner und Datei, speichert echt (Save / Save As)
// und indiziert alle benannten Strukturen des Projekts. Gleicher Name = gleiche Verbindung.
import * as fs from "fs";
import { resetZoom, placeAt as placeView, freeArea } from "../core/view";
import * as path from "path";
import { ipcRenderer } from "electron";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { generateSVG } from "../export";
import { Atom, Bond } from "../types";
import { serializeStructures, loadStructures, getRecords, getLive, onStructuresEdited, StructureRecord } from "../chemistry/structures";
import { parseCdxml, placeAt } from "./cdxml";
import { ReactionTable, MolarInfo, emptyTable, writeTable, readTable } from "./tables";
import { findReagent, reagentFormula } from "../chemistry/reagents";

const SHOWN_EXT = [".chem", ".cdxml", ".chemtable"];
const KEY = "chemable-project";

export const project = {
    dir: null as string | null,          // Projektordner
    file: null as string | null,         // geöffnete .chem-Datei (null = noch nie gespeichert)
    suggested: null as string | null,    // Vorschlag für "Speichern unter" (z. B. aus .cdxml)
    dirty: false,
};

const listeners: (() => void)[] = [];
export function onProjectChanged(fn: () => void) { listeners.push(fn); }
function notify() { updateTitle(); listeners.forEach(fn => fn()); }

let render: () => void = () => {};

// ---------------------------------------------------------------- Dateibaum
export interface TreeNode { name: string; path: string; dir: boolean; children?: TreeNode[] }
let tree: TreeNode[] = [];
export const getTree = () => tree;

function scanDir(dir: string, depth: number): TreeNode[] {
    if (depth > 6) return [];
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
    const out: TreeNode[] = [];
    for (const e of entries) {
        if (e.name.startsWith(".") || e.name === "node_modules") continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            const children = scanDir(p, depth + 1);
            if (children.length) out.push({ name: e.name, path: p, dir: true, children });
        } else if (SHOWN_EXT.includes(path.extname(e.name).toLowerCase())) out.push({ name: e.name, path: p, dir: false });
    }
    return out.sort((a, b) => a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true }));
}
const flatFiles = (nodes: TreeNode[]): string[] => nodes.flatMap(n => n.dir ? flatFiles(n.children ?? []) : [n.path]);

// ---------------------------------------------------------------- Strukturindex
export interface Occurrence { file: string; id: string; name: string; formula: string; mw: number | null; smiles?: string; atoms: Atom[]; bonds: Bond[] }
const index = new Map<string, { mtime: number; occ: Occurrence[] }>();

function indexFile(p: string) {
    let mtime: number;
    try { mtime = fs.statSync(p).mtimeMs; } catch { index.delete(p); return; }
    if (index.get(p)?.mtime === mtime) return;
    const occ: Occurrence[] = [];
    try {
        const data = JSON.parse(fs.readFileSync(p, "utf8"));
        const atoms: Atom[] = data.atoms ?? [], bonds: Bond[] = data.bonds ?? [];
        for (const r of (data.structures ?? []) as StructureRecord[]) {
            if (!r.name?.trim()) continue;
            const mine = atoms.filter(a => a.mol === r.id);
            if (!mine.length) continue;                       // nur Strukturen, die in der Zeichnung stehen
            const ids = new Set(mine.map(a => a.id));
            occ.push({ file: p, id: r.id, name: r.name.trim(), formula: r.formula, mw: r.mw, smiles: r.smiles, atoms: mine,
                       bonds: bonds.filter(b => b.type !== 4 && ids.has(b.id1) && ids.has(b.id2)) });
        }
    } catch { /* keine gültige Chemable-Datei */ }
    index.set(p, { mtime, occ });
}

// Ansatztabellen: welche Namen kommen in welcher Tabelle vor (für Querverweise)
const tableIndex = new Map<string, { mtime: number; title: string; keys: string[]; drawing: string | null }>();
function indexTable(p: string) {
    let mtime: number;
    try { mtime = fs.statSync(p).mtimeMs; } catch { tableIndex.delete(p); return; }
    if (tableIndex.get(p)?.mtime === mtime) return;
    try {
        const t = readTable(p);
        tableIndex.set(p, { mtime, title: t.title || path.basename(p, ".chemtable"),
                            keys: (t.rows ?? []).map(r => compoundKey(r.name ?? "")).filter(Boolean),
                            drawing: t.drawing ? path.resolve(path.dirname(p), t.drawing) : null });
    } catch { tableIndex.set(p, { mtime, title: path.basename(p), keys: [], drawing: null }); }
}
// Zeichnung, zu der eine Tabelle gehört (absoluter Pfad), für die Einrückung im Explorer
export const tableDrawing = (p: string) => tableIndex.get(p)?.drawing ?? null;
export const projectTableFiles = () => [...tableIndex.keys()];
export function tablesUsing(name: string): { file: string; title: string }[] {
    const k = compoundKey(name);
    return [...tableIndex.entries()].filter(([, t]) => t.keys.includes(k)).map(([file, t]) => ({ file, title: t.title }));
}

export function rescan() {
    tree = project.dir ? scanDir(project.dir, 0) : [];
    const all = flatFiles(tree);
    const files = all.filter(f => f.toLowerCase().endsWith(".chem"));
    for (const k of [...index.keys()]) if (!files.includes(k)) index.delete(k);
    files.forEach(indexFile);
    const tables = all.filter(f => f.toLowerCase().endsWith(".chemtable"));
    for (const k of [...tableIndex.keys()]) if (!tables.includes(k)) tableIndex.delete(k);
    tables.forEach(indexTable);
    notify();
}

// Molare Masse für einen Tabellennamen: gezeichnete Struktur (Projekt) > Reagenzienliste
export function resolveMolar(name: string, compounds = projectCompounds()): MolarInfo {
    if (!name.trim()) return { M: null, source: null };
    const reagent = findReagent(name);
    const c = compounds.find(q => q.key === compoundKey(name));
    if (c) {
        const o = c.occurrences.find(q => q.mw != null) ?? c.occurrences[0];
        // Nur ein Label (Et3N, NBS, KOCN): der Name zählt mehr als die als Formel gelesene Beschriftung
        const labelOnly = c.occurrences.every(q => { const a = q.atoms.filter(x => x.element !== "TEXT" && x.element !== "DUMMY"); return a.length === 1 && !!a[0].customLabel; });
        if (labelOnly && reagent) return { M: reagent.M, source: "database", rho: reagent.rho,
                                           formula: o.mw != null && Math.abs(o.mw - reagent.M) < 0.5 ? o.formula : reagentFormula(reagent) };
        if (labelOnly) return { M: o.mw, source: o.mw != null ? "drawing" : null, formula: o.formula, interpreted: o.mw != null };
        return { M: o.mw, source: o.mw != null ? "drawing" : null, formula: o.formula, rho: reagent?.rho,
                 warning: c.formulas.length > 1 ? `Same name, different formulas in the drawings: ${c.formulas.join(" / ")}` : undefined };
    }
    if (reagent) return { M: reagent.M, source: "database", rho: reagent.rho, formula: reagentFormula(reagent) };
    return { M: null, source: null };
}

// Tabelle öffnen: das Tabellen-Panel meldet sich hier an (vermeidet zyklische Importe)
let tableOpener: (p: string) => void = () => {};
export function setTableOpener(fn: (p: string) => void) { tableOpener = fn; }
export const openTable = (p: string) => tableOpener(p);

function tablePath(dir: string, name: string): string | null {
    const clean = name.trim().replace(/[\\/:*?"<>|]/g, "-").replace(/\.chemtable$/i, "");
    if (!clean) return null;
    const p = path.join(dir, clean + ".chemtable");
    if (fs.existsSync(p)) { alert(`"${path.basename(p)}" already exists.`); return null; }
    return p;
}

// Freier Tabellenname im Ordner: "Stufe1", "Stufe1 (2)", …
export function freeTableName(base: string, dir = project.dir): string {
    if (!dir) return base;
    for (let i = 1; ; i++) {
        const n = i === 1 ? base : `${base} (${i})`;
        if (!fs.existsSync(path.join(dir, n + ".chemtable"))) return n;
    }
}

export function newTable(name: string): string | null {
    if (!project.dir) return null;
    const p = tablePath(project.dir, name);
    if (!p) return null;
    const t = emptyTable(path.basename(p, ".chemtable"));
    // Verknüpfung zur offenen Zeichnung (für Querverweise und später die Druckansicht)
    if (project.file) t.drawing = path.relative(project.dir, project.file).split(path.sep).join("/");
    writeTable(p, t);
    rescan();
    openTable(p);
    return p;
}

// Offene Tabelle (das Tabellen-Panel meldet sich an), damit Umbenennen/Löschen sie mitnehmen kann
let tableState: { file: () => string | null; close: () => void; reload?: (p: string) => void } =
    { file: () => null, close: () => {} };
export function setTableState(s: typeof tableState) { tableState = s; }
// Eine Tabelle wurde von außen geschrieben (SI-Durchführung aus der Analytik): die offene neu lesen,
// sonst überschreibt sie beim nächsten Tippen die Änderung mit ihrem alten Stand.
export const reloadOpenTable = (p: string) => tableState.reload?.(p);

// Datei im Projekt umbenennen. Zeichnung: Tabellen, die auf sie zeigen, werden angepasst; offene Datei/Tabelle folgt.
export function renameProjectFile(p: string, newName: string): string | null {
    const ext = path.extname(p);
    const clean = newName.trim().replace(/[\\/:*?"<>|]/g, "-").replace(new RegExp(`\\${ext}$`, "i"), "");
    if (!clean) return null;
    const q = path.join(path.dirname(p), clean + ext);
    if (path.resolve(q) === path.resolve(p)) return p;
    if (fs.existsSync(q)) { alert(`"${path.basename(q)}" already exists.`); return null; }
    const openTableFile = tableState.file();
    if (openTableFile && path.resolve(openTableFile) === path.resolve(p)) tableState.close();
    fs.renameSync(p, q);
    if (ext.toLowerCase() === ".chemtable") {
        try { const t = readTable(q); if (t.title === path.basename(p, ext)) { t.title = clean; writeTable(q, t); } } catch { /* Titel bleibt */ }
        if (openTableFile && path.resolve(openTableFile) === path.resolve(p)) openTable(q);
    } else {
        for (const [tp, info] of tableIndex) {
            if (info.drawing !== path.resolve(p)) continue;
            try { const t = readTable(tp); t.drawing = path.relative(path.dirname(tp), q).split(path.sep).join("/"); writeTable(tp, t); } catch { /* nächste */ }
        }
        if (project.file && path.resolve(project.file) === path.resolve(p)) { project.file = q; updateTitle(); }
    }
    rescan();
    return q;
}

// In den Papierkorb. Offene Tabelle wird geschlossen; die offene Zeichnung bleibt im Editor (als ungespeichert).
export async function trashProjectFile(p: string): Promise<boolean> {
    const openTableFile = tableState.file();
    if (openTableFile && path.resolve(openTableFile) === path.resolve(p)) tableState.close();
    try { await (require("electron").shell as typeof import("electron").shell).trashItem(p); }
    catch (e) { alert("Could not move it to the trash: " + (e as Error).message); return false; }
    if (project.file && path.resolve(project.file) === path.resolve(p)) { project.file = null; project.suggested = p; project.dirty = true; updateTitle(); }
    rescan();
    return true;
}

// Gleiche Tabelle unter neuem Namen (im selben Ordner)
export function duplicateTable(src: string, t: ReactionTable, name: string): string | null {
    const dir = path.dirname(src);
    const p = tablePath(dir, name);
    if (!p) return null;
    const copy: ReactionTable = JSON.parse(JSON.stringify(t));
    copy.title = path.basename(p, ".chemtable");
    if (copy.drawing) copy.drawing = path.relative(dir, path.resolve(path.dirname(src), copy.drawing)).split(path.sep).join("/");
    writeTable(p, copy);
    rescan();
    openTable(p);
    return p;
}

// Gleicher Name (ohne Groß/Klein, Leerzeichen normalisiert) = gleiche Verbindung
export const compoundKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export interface Compound { key: string; name: string; occurrences: Occurrence[]; formulas: string[] }

export function projectCompounds(): Compound[] {
    const map = new Map<string, Compound>();
    const add = (o: Occurrence) => {
        const key = compoundKey(o.name);
        const c = map.get(key) ?? { key, name: o.name, occurrences: [], formulas: [] };
        c.occurrences.push(o);
        if (o.formula && !c.formulas.includes(o.formula)) c.formulas.push(o.formula);
        map.set(key, c);
    };
    for (const [file, e] of index) if (file !== project.file) e.occ.forEach(add);
    // Die geöffnete Zeichnung zählt mit ihrem aktuellen (evtl. ungespeicherten) Stand
    const recs = getRecords(), atoms = state.getAtoms(), bonds = state.getBonds();
    for (const s of getLive()) {
        const r = recs.get(s.id);
        if (!r?.name.trim()) continue;
        const ids = new Set(s.atomIds);
        add({ file: project.file ?? "", id: s.id, name: r.name.trim(), formula: r.formula, mw: r.mw, smiles: r.smiles,
              atoms: atoms.filter(a => ids.has(a.id)), bonds: bonds.filter(b => b.type !== 4 && ids.has(b.id1) && ids.has(b.id2)) });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// ---------------------------------------------------------------- Ordner
let watcher: fs.FSWatcher | null = null, watchTimer: ReturnType<typeof setTimeout> | undefined;
function remember() {
    try { localStorage.setItem(KEY, JSON.stringify({ dir: project.dir, file: project.file })); } catch { /* ignore */ }
}

export function setProjectDir(dir: string | null) {
    watcher?.close(); watcher = null;
    project.dir = dir && fs.existsSync(dir) ? dir : null;
    if (project.dir) {
        try {
            watcher = fs.watch(project.dir, { recursive: true }, () => {
                clearTimeout(watchTimer); watchTimer = setTimeout(rescan, 300);
            });
        } catch { /* ohne Live-Aktualisierung weiter */ }
    }
    remember();
    rescan();
}

// Wird aufgerufen, wenn der Nutzer selbst einen Ordner öffnet (nicht beim Wiederherstellen) – z. B. Einführung
let folderOpened: () => void = () => {};
export function onFolderOpened(fn: () => void) { folderOpened = fn; }

export async function openFolderDialog() {
    const d: string | null = await ipcRenderer.invoke("dialog-open-folder", project.dir ?? undefined);
    if (d) { setProjectDir(d); folderOpened(); }
}

// ---------------------------------------------------------------- Laden
export const displayName = () => project.file ? path.basename(project.file)
    : project.suggested ? path.basename(project.suggested) : "Untitled";

let titleOverride: string | null = null;
export function setTitleOverride(t: string | null) { titleOverride = t; updateTitle(); }

function updateTitle() {
    if (titleOverride) { document.title = titleOverride; return; }
    document.title = `${project.dirty ? "● " : ""}${displayName()}${project.dir ? " — " + path.basename(project.dir) : ""} — Chemable`;
}

function setDirty(v: boolean) {
    if (project.dirty === v) return;
    project.dirty = v; notify();
}

// Ungespeicherte Änderungen? -> Speichern / Verwerfen / Abbrechen. true = weitermachen
export async function confirmDiscard(): Promise<boolean> {
    if (!project.dirty) return true;
    const r: number = await ipcRenderer.invoke("ask-unsaved", displayName());
    if (r === 0) return save();
    return r === 1;
}

// Inhalt einer .chem-, .svg- (mit Chemable-Daten) oder .cdxml-Datei in die Zeichenfläche laden
export function applyDrawing(content: string, fileName: string): boolean {
    let atoms: Atom[], bonds: Bond[], graphics: any[], structures: StructureRecord[] | undefined;
    try {
        if (/\.cdxml$/i.test(fileName)) {
            const r = parseCdxml(content, uiState.currentBondLength, () => state.getNextId());
            if (!r.atoms.length && !r.graphics.length) { alert("No structures found in this CDXML file."); return false; }
            placeAt(r, 0, 0);
            ({ atoms, bonds, graphics } = r);
            if (r.warnings.length) setTimeout(() => alert("CDXML imported with notes:\n• " + r.warnings.join("\n• ")), 0);
        } else {
            let json = content;
            if (/\.svg$/i.test(fileName)) {
                const m = content.match(/<desc id="chemable-data">([\s\S]*?)<\/desc>/);
                if (!m) { alert("This SVG does not contain Chemable data."); return false; }
                json = m[1];
            }
            const d = JSON.parse(json);
            if (!d.atoms || !d.bonds) { alert("This is not a Chemable drawing."); return false; }
            ({ atoms, bonds } = d); graphics = d.graphics ?? []; structures = d.structures;
        }
    } catch (e) {
        alert("Could not open the file: " + (e as Error).message);
        return false;
    }
    state.setAtoms(atoms); state.setBonds(bonds); state.setGraphics(graphics);
    state.resetHistory();
    loadStructures(structures);
    state.clearSelection(); state.clearGraphicSelection();
    // Zeichnung links oben ins Bild holen
    const xs = atoms.map(a => a.x).concat(graphics.flatMap((g: any) => [g.x1, g.x2]));
    const ys = atoms.map(a => a.y).concat(graphics.flatMap((g: any) => [g.y1, g.y2]));
    // (in den freien Teil, nicht unter die angedockten Leisten)
    const fa = freeArea();
    resetZoom();
    if (xs.length) {
        // Ausdehnung samt Beschriftungen und Texten (lange Texte reichen weit über den Atompunkt hinaus)
        let minX = Math.min(...xs), minY = Math.min(...ys);
        try { generateSVG(atoms, bonds, new Set(), uiState.currentFontSize, { onBounds: b => { minX = b.minX; minY = b.minY; } }); } catch { /* Atompunkte genügen */ }
        placeView(minX, minY, fa.left + 30, fa.top + 24);
    }
    return true;
}

// Zeichnungen im Projektordner werden beim Wechsel automatisch gespeichert (das Projekt ist ein Block);
// Dateien außerhalb und neue, unbenannte Zeichnungen fragen weiter nach. Der Undo-Verlauf bleibt pro Datei.
const histories = new Map<string, ReturnType<typeof state.takeHistory>>();
export const inProject = (p: string | null) => !!(p && project.dir && path.resolve(p).startsWith(path.resolve(project.dir) + path.sep));
export async function leaveCurrent(): Promise<boolean> {
    if (project.dirty) {
        if (inProject(project.file) && /\.chem$/i.test(project.file!)) { if (!(await save())) return false; }
        else if (!(await confirmDiscard())) return false;
    }
    if (project.file) histories.set(project.file, state.takeHistory());
    return true;
}

export async function openPath(p: string, opts: { skipConfirm?: boolean } = {}): Promise<boolean> {
    if (!opts.skipConfirm && !(await leaveCurrent())) return false;
    let content: string;
    try { content = fs.readFileSync(p, "utf8"); } catch (e) { alert("Could not read the file: " + (e as Error).message); return false; }
    if (!applyDrawing(content, p)) return false;
    const h = histories.get(p);
    if (h) state.setHistory(h);
    const isChem = /\.chem$/i.test(p);
    project.file = isChem ? p : null;
    project.suggested = isChem ? null : p.replace(/\.(cdxml|svg)$/i, ".chem");
    project.dirty = false;
    remember();
    render();
    notify();
    return true;
}

export async function openFileDialog() {
    const p: string | null = await ipcRenderer.invoke("dialog-open-file", project.dir ?? undefined);
    if (p) await openPath(p);
}

// ---------------------------------------------------------------- Speichern
export async function save(asNew = false): Promise<boolean> {
    let p = project.file;
    if (!p || asNew) {
        const def = project.suggested ?? project.file ?? (project.dir ? path.join(project.dir, "Untitled.chem") : undefined);
        p = await ipcRenderer.invoke("dialog-save-file", def);
        if (!p) return false;
        if (!/\.chem$/i.test(p)) p += ".chem";
    }
    const data = JSON.stringify({ version: 2, atoms: state.getAtoms(), bonds: state.getBonds(),
                                  graphics: state.getGraphics(), structures: serializeStructures() });
    try { fs.writeFileSync(p, data, "utf8"); }
    catch (e) { alert("Saving failed: " + (e as Error).message); return false; }
    project.file = p; project.suggested = null; project.dirty = false;
    remember();
    rescan();
    return true;
}

// Neue, leere Zeichnung im Projektordner anlegen und öffnen
export async function newDrawing(name: string): Promise<boolean> {
    if (!project.dir) return false;
    const clean = name.trim().replace(/[\\/:*?"<>|]/g, "-");
    if (!clean) return false;
    const p = path.join(project.dir, /\.chem$/i.test(clean) ? clean : clean + ".chem");
    if (fs.existsSync(p)) { alert(`"${path.basename(p)}" already exists.`); return false; }
    if (!(await leaveCurrent())) return false;
    fs.writeFileSync(p, JSON.stringify({ version: 2, atoms: [], bonds: [], graphics: [], structures: [] }), "utf8");
    return openPath(p, { skipConfirm: true });
}

// ---------------------------------------------------------------- Start
// embed: Fenster für eine Struktur aus Office – kein Wiederherstellen, Strg+S und Schließen regelt embed-session
export function initProject(r: () => void, opts: { embed?: boolean } = {}) {
    render = r;
    state.onChange(() => setDirty(true));
    onStructuresEdited(() => setDirty(true));
    if (opts.embed) { updateTitle(); return; }

    // Strg+S / Strg+Umschalt+S / Strg+O – auch während in einem Feld geschrieben wird
    window.addEventListener("keydown", e => {
        if (!(e.ctrlKey || e.metaKey)) return;
        const k = e.key.toLowerCase();
        if (k === "s") { e.preventDefault(); e.stopPropagation(); save(e.shiftKey); }
        else if (k === "o") { e.preventDefault(); e.stopPropagation(); e.shiftKey ? openFolderDialog() : openFileDialog(); }
    }, true);

    // Fenster schließen mit ungespeicherten Änderungen
    let closing = false;
    window.addEventListener("beforeunload", e => {
        if (!project.dirty || closing) return;
        e.returnValue = false;
        setTimeout(async () => {
            const res: number = await ipcRenderer.invoke("ask-unsaved", displayName());
            if (res === 2 || (res === 0 && !(await save()))) return;
            closing = true;
            ipcRenderer.invoke("force-close");
        }, 0);
    });

    // Letzten Projektordner und letzte Datei wiederherstellen
    let saved: { dir?: string | null; file?: string | null } = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { /* ignore */ }
    if (saved.dir) setProjectDir(saved.dir);
    if (saved.file && fs.existsSync(saved.file)) openPath(saved.file, { skipConfirm: true });
    updateTitle();
}
