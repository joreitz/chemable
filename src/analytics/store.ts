// src/analytics/store.ts
// Ablage: <Projekt>/analytics/<Name>/data.yaml (früher data.json, wird beim Speichern ersetzt), angehängte Dateien im selben Ordner.
// Wird eine Verbindung umbenannt, findet der Strukturschlüssel (key) den alten Ordner und benennt ihn um.
import * as fs from "fs";
import * as path from "path";
import { project } from "../io/project";
import { CompoundData, emptyData, AttachedFile } from "./model";
import { readYamlFile, writeYamlFile, firstExisting } from "../io/yaml";

const safe = (name: string) => name.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "_") || "_";
export const analyticsRoot = () => project.dir ? path.join(project.dir, "analytics") : null;
export function compoundFolder(name: string): string | null {
    const r = analyticsRoot();
    return r ? path.join(r, safe(name)) : null;
}

function readData(dir: string): CompoundData | null {
    try {
        const f = firstExisting(path.join(dir, "data.yaml"), path.join(dir, "data.json"));
        if (!f) return null;
        const d = readYamlFile(f);
        return d?.type === "chemable-analytics" && Array.isArray(d.entries) ? d : null;
    } catch { return null; }
}

export function listData(): CompoundData[] {
    const r = analyticsRoot();
    if (!r) return [];
    try { return fs.readdirSync(r).map(n => readData(path.join(r, n))).filter((d): d is CompoundData => !!d); } catch { return []; }
}
// Für häufige Abfragen (Substanzliste): kurz zwischengespeichert, nach dem Speichern neu
let cache: { dir: string; t: number; list: CompoundData[] } | null = null;
export function cachedData(): CompoundData[] {
    const r = analyticsRoot() ?? "";
    if (!cache || cache.dir !== r || Date.now() - cache.t > 3000) cache = { dir: r, t: Date.now(), list: listData() };
    return cache.list;
}
let onSave: (() => void)[] = [];
export function onDataSaved(fn: () => void) { onSave.push(fn); }

// Einstellungen der Übersicht (Spalten, markierte Verbindungen) – im Projekt, damit alle dieselbe Liste sehen
export interface OverviewSettings { columns: string[]; starred: string[]; onlyStarred?: boolean }
export function loadOverview(): OverviewSettings | null {
    const r = analyticsRoot();
    const f = r ? firstExisting(path.join(r, "overview.yaml"), path.join(r, "overview.json")) : null;
    try { return f ? readYamlFile(f) : null; } catch { return null; }
}
export function saveOverview(o: OverviewSettings) {
    const r = analyticsRoot();
    if (!r) return;
    fs.mkdirSync(r, { recursive: true });
    writeYamlFile(path.join(r, "overview.yaml"), o, path.join(r, "overview.json"));
}
// Hat ein Eintrag schon Inhalt (Werte oder Dateien)? Sonst ist er nur "gemessen" markiert.
export function hasContent(e: { values: Record<string, string | string[][]>; files: unknown[] }): boolean {
    return e.files.length > 0 || Object.values(e.values).some(v => typeof v === "string" ? !!v.trim() : Array.isArray(v) && v.some(r => r.some(c => c?.trim())));
}

export function loadData(name: string, key?: string): CompoundData {
    const dir = compoundFolder(name);
    if (!dir) return emptyData(name);
    const d = readData(dir);
    if (d) return d;
    // umbenannt? über den Strukturschlüssel suchen und den Ordner mitnehmen
    const r = analyticsRoot()!;
    if (key) try {
        for (const n of fs.readdirSync(r)) {
            const old = readData(path.join(r, n));
            if (old?.key === key) {
                try { fs.renameSync(path.join(r, n), dir); } catch { return { ...old, compound: name }; }
                const moved = { ...old, compound: name };
                saveData(moved);
                return moved;
            }
        }
    } catch { /* noch kein Ordner */ }
    return { ...emptyData(name), key };
}

export function saveData(d: CompoundData) {
    const dir = compoundFolder(d.compound);
    if (!dir) throw new Error("Open a project folder first (File → Open Folder).");
    fs.mkdirSync(dir, { recursive: true });
    writeYamlFile(path.join(dir, "data.yaml"), d, path.join(dir, "data.json"));
    cache = null;
    for (const fn of onSave) fn();
}

// Datei oder Ordner (Bruker) in den Ordner der Verbindung kopieren; eindeutiger Name
export function copyIn(d: CompoundData, src: string, wantName?: string): string {
    const dir = compoundFolder(d.compound);
    if (!dir) throw new Error("Open a project folder first (File → Open Folder).");
    fs.mkdirSync(dir, { recursive: true });
    const base = safe(wantName ?? path.basename(src));
    let name = base, i = 2;
    const ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
    while (fs.existsSync(path.join(dir, name)) || name === "data.json" || name === "data.yaml") name = `${stem}-${i++}${ext}`;
    const st = fs.statSync(src);
    if (st.isDirectory()) fs.cpSync(src, path.join(dir, name), { recursive: true });
    else fs.copyFileSync(src, path.join(dir, name));
    return name;
}
export function writeIn(d: CompoundData, name: string, data: string | Buffer): string {
    const dir = compoundFolder(d.compound);
    if (!dir) throw new Error("Open a project folder first (File → Open Folder).");
    fs.mkdirSync(dir, { recursive: true });
    let n = safe(name), i = 2;
    const ext = path.extname(n), stem = n.slice(0, n.length - ext.length);
    while (fs.existsSync(path.join(dir, n))) n = `${stem}-${i++}${ext}`;
    fs.writeFileSync(path.join(dir, n), data);
    return n;
}
export function filePath(d: CompoundData, f: AttachedFile | string): string {
    return path.join(compoundFolder(d.compound) ?? "", typeof f === "string" ? f : f.file);
}
export function removeFile(d: CompoundData, name: string) {
    const p = filePath(d, name);
    try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* weg */ }
}
