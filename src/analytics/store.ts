// src/analytics/store.ts
// Ablage: <Projekt>/analytics/<Name>/data.json, angehängte Dateien im selben Ordner.
// Wird eine Verbindung umbenannt, findet der Strukturschlüssel (key) den alten Ordner und benennt ihn um.
import * as fs from "fs";
import * as path from "path";
import { project } from "../io/project";
import { CompoundData, emptyData, AttachedFile } from "./model";

const safe = (name: string) => name.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "_") || "_";
export const analyticsRoot = () => project.dir ? path.join(project.dir, "analytics") : null;
export function compoundFolder(name: string): string | null {
    const r = analyticsRoot();
    return r ? path.join(r, safe(name)) : null;
}

function readData(dir: string): CompoundData | null {
    try {
        const d = JSON.parse(fs.readFileSync(path.join(dir, "data.json"), "utf8"));
        return d?.type === "chemable-analytics" && Array.isArray(d.entries) ? d : null;
    } catch { return null; }
}

export function listData(): CompoundData[] {
    const r = analyticsRoot();
    if (!r) return [];
    try { return fs.readdirSync(r).map(n => readData(path.join(r, n))).filter((d): d is CompoundData => !!d); } catch { return []; }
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
    fs.writeFileSync(path.join(dir, "data.json"), JSON.stringify(d, null, 1));
}

// Datei oder Ordner (Bruker) in den Ordner der Verbindung kopieren; eindeutiger Name
export function copyIn(d: CompoundData, src: string, wantName?: string): string {
    const dir = compoundFolder(d.compound);
    if (!dir) throw new Error("Open a project folder first (File → Open Folder).");
    fs.mkdirSync(dir, { recursive: true });
    const base = safe(wantName ?? path.basename(src));
    let name = base, i = 2;
    const ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
    while (fs.existsSync(path.join(dir, name)) || name === "data.json") name = `${stem}-${i++}${ext}`;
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
