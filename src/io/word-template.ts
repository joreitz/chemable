// src/io/word-template.ts
// Baut Chemable.dotm: eine globale Word-Vorlage mit den VBA-Modulen aus office/word (Doppelklick → Chemable).
// vbaProject.bin entsteht hier selbst (MS-OVBA: Kompression, dir/PROJECT-Streams; MS-CFB: Verbunddatei),
// ohne Leistungs-Cache – Word übersetzt den Quelltext beim ersten Laden.
import * as crypto from "crypto";
import { zip } from "./zip";

export interface VbaModule { name: string; kind: "module" | "class" | "document"; source: string }

// --- MS-OVBA 2.4.1: Kompression (LZ77 in 4-KB-Blöcken) ---
function compressChunk(src: Buffer, start: number, end: number): number[] {
    const out: number[] = [];
    let pos = start;
    while (pos < end) {
        const flagAt = out.length; out.push(0);
        let flags = 0;
        for (let bit = 0; bit < 8 && pos < end; bit++) {
            const diff = pos - start;
            let bitCount = 4;
            while ((1 << bitCount) < diff) bitCount++;
            const maxLen = (0xffff >> bitCount) + 3;
            let bestLen = 0, bestOff = 0;
            for (let c = pos - 1; c >= start; c--) {
                let len = 0;
                while (len < maxLen && pos + len < end && src[c + len] === src[pos + len]) len++;
                if (len > bestLen) { bestLen = len; bestOff = pos - c; if (len === maxLen) break; }
            }
            if (bestLen >= 3) {
                const token = ((bestOff - 1) << (16 - bitCount)) | (bestLen - 3);
                out.push(token & 0xff, (token >> 8) & 0xff);
                flags |= 1 << bit;
                pos += bestLen;
            } else out.push(src[pos++]);
        }
        out[flagAt] = flags;
    }
    return out;
}

export function ovbaCompress(src: Buffer): Buffer {
    const out: number[] = [0x01];
    for (let start = 0; start < src.length; start += 4096) {
        const end = Math.min(src.length, start + 4096);
        const chunk = compressChunk(src, start, end);
        if (chunk.length > 4096) {
            if (end - start !== 4096) throw new Error("VBA source cannot be compressed");
            out.push(0xff, 0x3f);                                   // unkomprimierter Block
            for (let i = start; i < end; i++) out.push(src[i]);
        } else {
            const header = (chunk.length - 1) | (0b011 << 12) | 0x8000;   // Größe inkl. Kopf − 3
            out.push(header & 0xff, header >> 8);
            for (const b of chunk) out.push(b);
        }
    }
    return Buffer.from(out);
}

// --- Bausteine ---
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const mbcs = (s: string) => Buffer.from(s, "latin1");
const utf16 = (s: string) => Buffer.from(s, "utf16le");
const rec = (id: number, data: Buffer = Buffer.alloc(0)) => Buffer.concat([u16(id), u32(data.length), data]);

// --- dir-Stream (MS-OVBA 2.3.4.2) ---
function dirStream(project: string, modules: VbaModule[]): Buffer {
    const stdole = "*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\System32\\stdole2.tlb#OLE Automation";
    const parts: Buffer[] = [
        rec(0x0001, u32(1)),                                    // SysKind: Win32
        rec(0x0002, u32(0x409)), rec(0x0014, u32(0x409)),       // LCID, LCIDINVOKE
        rec(0x0003, u16(1252)),                                 // Codepage
        rec(0x0004, mbcs(project)),
        rec(0x0005), rec(0x0040),                               // DocString
        rec(0x0006), rec(0x003d),                               // HelpFile
        rec(0x0007, u32(0)), rec(0x0008, u32(0)),               // HelpContext, LibFlags
        Buffer.concat([u16(0x0009), u32(4), u32(1), u16(0)]),   // Version
        rec(0x000c), rec(0x003c),                               // Constants
        // Verweis: OLE Automation
        rec(0x0016, mbcs("stdole")), rec(0x003e, utf16("stdole")),
        rec(0x000d, Buffer.concat([u32(stdole.length), mbcs(stdole), u32(0), u16(0)])),
        // Module
        Buffer.concat([u16(0x000f), u32(2), u16(modules.length)]),
        rec(0x0013, u16(0xffff)),
    ];
    for (const m of modules) parts.push(
        rec(0x0019, mbcs(m.name)), rec(0x0047, utf16(m.name)),
        rec(0x001a, mbcs(m.name)), rec(0x0032, utf16(m.name)),
        rec(0x001c), rec(0x0048),
        rec(0x0031, u32(0)),                                    // Quelltext ab Anfang des Streams
        rec(0x001e, u32(0)),
        rec(0x002c, u16(0xffff)),
        Buffer.concat([u16(m.kind === "module" ? 0x0021 : 0x0022), u32(0)]),
        Buffer.concat([u16(0x002b), u32(0)]));
    parts.push(Buffer.concat([u16(0x0010), u32(0)]));
    return Buffer.concat(parts);
}

// --- PROJECT-Stream mit verschlüsseltem Schutzstatus (MS-OVBA 2.4.3.2) ---
function encrypt(projectId: string, data: Buffer): string {
    const seed = crypto.randomBytes(1)[0], version = 2;
    let projKey = 0;
    for (const b of mbcs(projectId)) projKey = (projKey + b) & 0xff;
    const out = [seed, version ^ seed, projKey ^ seed];
    let unencrypted1 = projKey, encrypted1 = projKey ^ seed, encrypted2 = version ^ seed;
    const push = (b: number) => {
        const e = b ^ ((encrypted2 + unencrypted1) & 0xff);
        out.push(e);
        encrypted2 = encrypted1; encrypted1 = e; unencrypted1 = b;
    };
    const ignored = (seed & 6) / 2;
    for (let i = 0; i < ignored; i++) push(crypto.randomBytes(1)[0]);
    for (const b of u32(data.length)) push(b);
    for (const b of data) push(b);
    return Buffer.from(out).toString("hex").toUpperCase();
}

function projectStream(project: string, id: string, modules: VbaModule[]): Buffer {
    const line = (m: VbaModule) => m.kind === "document" ? `Document=${m.name}/&H00000000` : m.kind === "class" ? `Class=${m.name}` : `Module=${m.name}`;
    const text = [
        `ID="${id}"`, ...modules.map(line), `Name="${project}"`, `HelpContextID="0"`, `VersionCompatible32="393222000"`,
        `CMG="${encrypt(id, u32(0))}"`, `DPB="${encrypt(id, Buffer.from([0]))}"`, `GC="${encrypt(id, Buffer.from([0xff]))}"`,
        ``, `[Host Extender Info]`, `&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000`,
        ``, `[Workspace]`, ...modules.map(m => `${m.name}=0, 0, 0, 0, C`), ``,
    ].join("\r\n");
    return mbcs(text);
}

const projectWm = (modules: VbaModule[]) => Buffer.concat([
    ...modules.flatMap(m => [mbcs(m.name + "\0"), utf16(m.name + "\0")]), u16(0)]);

// --- MS-CFB: Verbunddatei (Version 3, 512-Byte-Sektoren, Mini-Stream für alles unter 4096 Bytes) ---
interface Node { name: string; type: 1 | 2 | 5; data?: Buffer; children?: Node[] }
const FREE = 0xffffffff, END = 0xfffffffe, FATSECT = 0xfffffffd, NONE = 0xffffffff;

export function cfb(root: Node[]): Buffer {
    // Einträge in Reihenfolge: Root, dann alle Knoten (Tiefensuche)
    const entries: { node: Node; left: number; right: number; child: number; color: number; start: number; size: number }[] = [];
    const add = (node: Node) => { entries.push({ node, left: NONE, right: NONE, child: NONE, color: 1, start: END, size: 0 }); return entries.length - 1; };
    const cmp = (a: string, b: string) => a.length !== b.length ? a.length - b.length : (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);
    // Geschwister als ausgeglichener Suchbaum; Rot-Schwarz-gültig: unterste, unvollständige Ebene rot
    const tree = (nodes: Node[]): number => {
        const ids = nodes.slice().sort((a, b) => cmp(a.name, b.name)).map(add);
        const full = Math.floor(Math.log2(ids.length + 1));
        const build = (lo: number, hi: number, depth: number): number => {
            if (lo > hi) return NONE;
            const mid = (lo + hi) >> 1, e = entries[ids[mid]];
            e.color = depth >= full ? 0 : 1;
            e.left = build(lo, mid - 1, depth + 1);
            e.right = build(mid + 1, hi, depth + 1);
            return ids[mid];
        };
        const top = build(0, ids.length - 1, 0);
        for (const id of ids) { const n = entries[id].node; if (n.children?.length) entries[id].child = tree(n.children); }
        return top;
    };
    const rootId = add({ name: "Root Entry", type: 5 });
    entries[rootId].child = tree(root);

    // Mini-Stream und große Streams
    const mini: Buffer[] = [], miniFat: number[] = [];
    const large: { id: number; data: Buffer }[] = [];
    entries.forEach((e, id) => {
        const d = e.node.data;
        if (e.node.type !== 2 || !d) return;
        e.size = d.length;
        if (d.length === 0) return;
        if (d.length < 4096) {
            const n = Math.ceil(d.length / 64), first = miniFat.length;
            for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : first + i + 1);
            e.start = first;
            mini.push(d, Buffer.alloc(n * 64 - d.length));
        } else large.push({ id, data: d });
    });
    const miniStream = Buffer.concat(mini);

    const sectors: Buffer[] = [], fat: number[] = [];
    const place = (data: Buffer, marker?: number): number => {
        const n = Math.max(1, Math.ceil(data.length / 512)), first = sectors.length;
        for (let i = 0; i < n; i++) {
            const s = Buffer.alloc(512); data.copy(s, 0, i * 512, Math.min(data.length, (i + 1) * 512));
            sectors.push(s); fat.push(marker ?? (i === n - 1 ? END : first + i + 1));
        }
        return first;
    };
    if (miniStream.length) { entries[rootId].start = place(miniStream); entries[rootId].size = miniStream.length; }
    for (const l of large) entries[l.id].start = place(l.data);
    let miniFatStart = END, miniFatCount = 0;
    if (miniFat.length) {
        const b = Buffer.alloc(Math.ceil(miniFat.length / 128) * 512, 0xff);
        miniFat.forEach((v, i) => b.writeUInt32LE(v, i * 4));
        miniFatStart = place(b); miniFatCount = b.length / 512;
    }
    // Verzeichnis
    const dir = Buffer.alloc(Math.ceil(entries.length / 4) * 512);
    for (let i = entries.length; i < dir.length / 128; i++) {
        dir.writeUInt32LE(NONE, i * 128 + 68); dir.writeUInt32LE(NONE, i * 128 + 72); dir.writeUInt32LE(NONE, i * 128 + 76);
    }
    entries.forEach((e, i) => {
        const o = i * 128, name = utf16(e.node.name + "\0");
        name.copy(dir, o); dir.writeUInt16LE(name.length, o + 64);
        dir[o + 66] = e.node.type; dir[o + 67] = e.color;
        dir.writeUInt32LE(e.left, o + 68); dir.writeUInt32LE(e.right, o + 72); dir.writeUInt32LE(e.child, o + 76);
        dir.writeUInt32LE(e.node.type === 1 ? 0 : e.start, o + 116);
        dir.writeUInt32LE(e.size, o + 120);
    });
    const dirStart = place(dir);
    // FAT-Sektoren (zählen selbst mit)
    let nFat = 1;
    while (nFat * 128 < sectors.length + nFat) nFat++;
    if (nFat > 109) throw new Error("file too large");
    const fatStart = sectors.length;
    for (let i = 0; i < nFat; i++) { sectors.push(Buffer.alloc(512)); fat.push(FATSECT); }
    const fatBuf = Buffer.alloc(nFat * 512, 0xff);
    fat.forEach((v, i) => fatBuf.writeUInt32LE(v, i * 4));
    for (let i = 0; i < nFat; i++) fatBuf.copy(sectors[fatStart + i], 0, i * 512, (i + 1) * 512);

    const h = Buffer.alloc(512);
    Buffer.from("D0CF11E0A1B11AE1", "hex").copy(h, 0);
    h.writeUInt16LE(0x003e, 24); h.writeUInt16LE(0x0003, 26); h.writeUInt16LE(0xfffe, 28);
    h.writeUInt16LE(9, 30); h.writeUInt16LE(6, 32);
    h.writeUInt32LE(nFat, 44); h.writeUInt32LE(dirStart, 48); h.writeUInt32LE(4096, 56);
    h.writeUInt32LE(miniFatStart, 60); h.writeUInt32LE(miniFatCount, 64);
    h.writeUInt32LE(END, 68); h.writeUInt32LE(0, 72);
    for (let i = 0; i < 109; i++) h.writeUInt32LE(i < nFat ? fatStart + i : FREE, 76 + i * 4);
    return Buffer.concat([h, ...sectors]);
}

// --- vbaProject.bin und .dotm ---
// Quelltext wie im Stream gespeichert: Exportkopf weg, Attribute vollständig, CRLF
export function moduleSource(m: VbaModule): string {
    let lines = m.source.replace(/\r\n/g, "\n").split("\n");
    const firstAttr = lines.findIndex(l => l.startsWith("Attribute "));
    if (firstAttr > 0) lines = lines.slice(firstAttr);
    const code = lines.filter(l => !l.startsWith("Attribute "));
    const attrs = m.kind === "module" ? [`Attribute VB_Name = "${m.name}"`]
        : m.kind === "class" ? [`Attribute VB_Name = "${m.name}"`, `Attribute VB_Base = "0{FCFB3D2A-A0FA-1068-A738-08002B3371B5}"`,
            `Attribute VB_GlobalNameSpace = False`, `Attribute VB_Creatable = False`, `Attribute VB_PredeclaredId = False`,
            `Attribute VB_Exposed = False`, `Attribute VB_TemplateDerived = False`, `Attribute VB_Customizable = False`]
        : [`Attribute VB_Name = "${m.name}"`, `Attribute VB_Base = "1Normal.ThisDocument"`, `Attribute VB_GlobalNameSpace = False`,
            `Attribute VB_Creatable = False`, `Attribute VB_PredeclaredId = True`, `Attribute VB_Exposed = True`,
            `Attribute VB_TemplateDerived = True`, `Attribute VB_Customizable = True`];
    while (code.length && code[code.length - 1].trim() === "") code.pop();
    return [...attrs, ...code].join("\r\n") + "\r\n";
}

export function vbaProject(project: string, modules: VbaModule[], id = "{4E3B8A61-2C0D-4F7E-9B15-6A2D8C4F1E37}"): Buffer {
    for (const m of modules) if (/[^\x00-\x7e]/.test(m.source)) throw new Error(`VBA module ${m.name}: use ASCII only`);
    return cfb([
        { name: "PROJECT", type: 2, data: projectStream(project, id, modules) },
        { name: "PROJECTwm", type: 2, data: projectWm(modules) },
        { name: "VBA", type: 1, children: [
            { name: "_VBA_PROJECT", type: 2, data: Buffer.from([0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00]) },
            { name: "dir", type: 2, data: ovbaCompress(dirStream(project, modules)) },
            ...modules.map(m => ({ name: m.name, type: 2 as const, data: ovbaCompress(mbcs(moduleSource(m))) })),
        ] },
    ]);
}

export function wordTemplate(project: string, modules: VbaModule[]): Buffer {
    const all: VbaModule[] = [{ name: "ThisDocument", kind: "document", source: "Option Explicit\n" }, ...modules];
    return zip([
        { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.template.macroEnabledTemplate.main+xml"/></Types>` },
        { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2007/relationships/ui/extensibility" Target="customUI/customUI.xml"/></Relationships>` },
        // Reiter "Chemable" (experimentell): Verbindungsnummern als Felder, die an Strukturen hängen
        { name: "customUI/customUI.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<customUI xmlns="http://schemas.microsoft.com/office/2006/01/customui"><ribbon><tabs><tab id="chemableTab" label="Chemable"><group id="chemableNumbers" label="Compound numbers (experimental)"><button id="chemableInsertNumber" label="Insert number" size="large" imageMso="SymbolInsert" screentip="Insert a compound number from Chemable" supertip="Inserts the number of a compound of the open Chemable project as a field. Update numbers sets them to the current names." onAction="RibbonInsertNumber"/><button id="chemableUpdateNumbers" label="Update numbers" size="large" imageMso="Refresh" screentip="Update compound numbers" supertip="Sets every compound number field in this document to the current name in Chemable." onAction="RibbonUpdateNumbers"/></group></tab></tabs></ribbon></customUI>` },
        { name: "word/document.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:sectPr/></w:body></w:document>` },
        { name: "word/_rels/document.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>` },
        { name: "word/vbaProject.bin", data: vbaProject(project, all) },
    ]);
}
