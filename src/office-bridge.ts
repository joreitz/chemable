// src/office-bridge.ts (Hauptprozess)
// Brücke zu ONLYOFFICE und LibreOffice: ein kleiner HTTP-Server nur auf 127.0.0.1. Die Office-Erweiterung
// schickt die Daten einer Struktur (POST /edit), Chemable öffnet sie in einem eigenen Fenster, und jedes
// Strg+S dort landet als neues Bild + Daten bei der Erweiterung (GET /updates, lange Abfrage).
// Jede Anfrage außer /ping braucht den Token aus <AppData>/chemable/office-bridge.json – den bekommen
// Plugin und Erweiterung bei der Installation; Webseiten im Browser kennen ihn nicht.
import { app, BrowserWindow, ipcMain, dialog } from "electron";
import * as http from "http";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import * as os from "os";
import { bytesFromDataUrl, payloadJsonFromImage } from "./core/embed-image";

export const DEFAULT_PORT = 47815;
const LONG_POLL_MS = 25000;
const MAX_BODY = 64 * 1024 * 1024;

export interface Update { seq: number; data: string; png: string; svg?: string; widthMm: number; heightMm: number }   // png/svg: Bild für ONLYOFFICE/LibreOffice
interface Session {
    id: string; source: string; data: string;
    win: BrowserWindow | null;
    seq: number; last: Update | null;
    closed: boolean;        // Fenster in Chemable geschlossen
    detached: boolean;      // Office hört nicht mehr zu
    waiters: Set<() => void>;
}
export interface BridgeOptions {
    indexHtml: string;
    windowOptions?: Electron.BrowserWindowConstructorOptions;
    onEditWindow?: (w: BrowserWindow) => void;
}

const sessions = new Map<string, Session>();
const editWindows = new Set<BrowserWindow>();
let status: { port: number; token: string; running: boolean; error?: string } = { port: DEFAULT_PORT, token: "", running: false };

export function bridgeConfig(): { port: number; token: string } {
    // feste Stelle statt userData: Entwicklungsstart (userData "Electron") und installierte App
    // teilen sich so denselben Token, ein einmal installiertes Plugin passt zu beiden
    const file = path.join(app.getPath("appData"), "chemable", "office-bridge.json");
    for (const f of [file, path.join(app.getPath("userData"), "office-bridge.json")]) {
        try {
            const c = JSON.parse(fs.readFileSync(f, "utf8"));
            if (!c.token || !c.port) continue;
            if (f !== file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(c, null, 1), { mode: 0o600 }); }
            return c;
        } catch { /* nächste Stelle */ }
    }
    const c = { port: DEFAULT_PORT, token: crypto.randomBytes(18).toString("base64url") };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(c, null, 1), { mode: 0o600 });
    return c;
}

// Befehl, mit dem LibreOffice Chemable startet, wenn es noch nicht läuft
export function launchCommand(): string[] {
    if (app.isPackaged) return [process.env.APPIMAGE || process.execPath, "--office"];
    // Entwicklung (npm start = electron dist/main.js): dieselbe Hauptdatei
    return [process.execPath, require.main?.filename ?? path.join(app.getAppPath(), "main.js"), "--office"];
}

export const isEditWindow = (w: BrowserWindow) => editWindows.has(w);
const mainWindow = () => BrowserWindow.getAllWindows().find(w => !editWindows.has(w) && !w.isDestroyed() && w.isVisible())
                      ?? BrowserWindow.getAllWindows().find(w => !editWindows.has(w) && !w.isDestroyed());

function wake(s: Session) { for (const f of s.waiters) f(); s.waiters.clear(); }

function openEditWindow(opts: BridgeOptions, s: Session) {
    const w = new BrowserWindow({ width: 1000, height: 720, ...opts.windowOptions,
                                  webPreferences: { nodeIntegration: true, contextIsolation: false, ...opts.windowOptions?.webPreferences } });
    s.win = w; editWindows.add(w);
    w.on("closed", () => { editWindows.delete(w); s.win = null; s.closed = true; wake(s); });
    w.loadFile(opts.indexHtml, { query: { embed: s.id } });
    if (opts.windowOptions?.show !== false) { w.show(); w.focus(); }
    opts.onEditWindow?.(w);
}

// Auswahl (sonst alles) aus dem Hauptfenster holen
let exportSeq = 0;
const exportWaiters = new Map<number, (p: any) => void>();
// channel: "office-export" (Auswahl als Bild + Daten) oder "office-compounds" (benannte Verbindungen)
function exportFromMain(channel = "office-export"): Promise<any> {
    const w = mainWindow();
    if (!w) return Promise.resolve(null);
    const id = ++exportSeq;
    return new Promise(res => {
        const t = setTimeout(() => { exportWaiters.delete(id); res(null); }, 15000);
        exportWaiters.set(id, p => { clearTimeout(t); res(p); });
        w.webContents.send(channel, id);
    });
}

function readText(req: http.IncomingMessage): Promise<string> {
    return new Promise((res, rej) => {
        const parts: Buffer[] = []; let n = 0;
        req.on("data", (c: Buffer) => { n += c.length; if (n > MAX_BODY) { rej(new Error("too large")); req.destroy(); } else parts.push(c); });
        req.on("end", () => res(Buffer.concat(parts).toString("utf8")));
        req.on("error", rej);
    });
}

const validData = (d: string | null | undefined): d is string => {
    try { return !!d && Array.isArray(JSON.parse(d).atoms); } catch { return false; }
};

// Word schickt den markierten Bereich als Flat-OPC-XML (Range.WordOpenXML): Bild darin finden –
// bei frei platzierten Bildern das mit dem Namen der Form, sonst das erste (PNG bevorzugt)
export function imageFromFlatOpc(xml: string, shapeName = ""): Buffer | null {
    const parts = new Map<string, { type: string; body: string }>();
    for (const m of xml.matchAll(/<pkg:part\b([^>]*)>([\s\S]*?)<\/pkg:part>/g)) {
        const name = /pkg:name="([^"]+)"/.exec(m[1])?.[1], type = /pkg:contentType="([^"]+)"/.exec(m[1])?.[1] ?? "";
        if (name) parts.set(name, { type, body: m[2] });
    }
    const bin = (name: string | undefined) => {
        const b = name ? /<pkg:binaryData>([\s\S]*?)<\/pkg:binaryData>/.exec(parts.get(name)?.body ?? "")?.[1] : undefined;
        return b ? Buffer.from(b.replace(/\s+/g, ""), "base64") : null;
    };
    if (shapeName) {
        const esc = shapeName.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
        const doc = parts.get("/word/document.xml")?.body ?? "";
        const rels = parts.get("/word/_rels/document.xml.rels")?.body ?? "";
        for (const d of doc.matchAll(/<w:drawing>([\s\S]*?)<\/w:drawing>/g)) {
            if (!d[1].includes(`name="${esc}"`)) continue;
            const rid = /r:embed="([^"]+)"/.exec(d[1])?.[1];
            const target = rid ? new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels) : null;
            const t = target?.[1] ?? target?.[2];
            if (t) { const b = bin("/word/" + t.replace(/^\.?\//, "")); if (b) return b; }
        }
    }
    const images = [...parts.entries()].filter(([, p]) => p.type.startsWith("image/"));
    const pick = images.find(([, p]) => p.type === "image/png") ?? images[0];
    return pick ? bin(pick[0]) : null;
}

function readBody(req: http.IncomingMessage): Promise<any> {
    return new Promise((res, rej) => {
        const parts: Buffer[] = []; let n = 0;
        req.on("data", (c: Buffer) => { n += c.length; if (n > MAX_BODY) { rej(new Error("too large")); req.destroy(); } else parts.push(c); });
        req.on("end", () => { try { res(parts.length ? JSON.parse(Buffer.concat(parts).toString("utf8")) : {}); } catch (e) { rej(e); } });
        req.on("error", rej);
    });
}

export function startOfficeBridge(opts: BridgeOptions) {
    const cfg = bridgeConfig();
    status = { ...cfg, running: false };
    // Startbefehl für die Word-Vorlage (startet Chemable bei Doppelklick, wenn es nicht läuft)
    try {
        const q = (a: string) => /[\s"]/.test(a) ? `"${a.replace(/"/g, "")}"` : a;
        fs.writeFileSync(path.join(app.getPath("appData"), "chemable", "launch.txt"), launchCommand().map(q).join(" ") + "\r\n");
    } catch { /* nur Komfort */ }

    ipcMain.handle("office-bridge-info", () => ({ ...status, launch: launchCommand(), userData: app.getPath("userData") }));
    ipcMain.handle("embed-get", (_e, id: string) => {
        const s = sessions.get(id);
        return s ? { data: s.data, source: s.source, detached: s.detached } : null;
    });
    // Strg+S im Bearbeiten-Fenster: neues Bild an die wartende Office-Erweiterung
    ipcMain.handle("embed-save", (_e, id: string, u: Omit<Update, "seq">) => {
        const s = sessions.get(id);
        if (!s || s.detached) return { ok: false };
        s.last = { ...u, seq: ++s.seq };
        s.data = u.data;
        wake(s);
        return { ok: true };
    });
    ipcMain.handle("ask-embed-close", async (e, source: string) => {
        const w = BrowserWindow.fromWebContents(e.sender)!;
        const r = await dialog.showMessageBox(w, { type: "question", buttons: ["Update", "Don't update", "Cancel"], defaultId: 0, cancelId: 2,
            message: `Update the structure in ${source}?`, detail: "Your latest changes have not been sent yet." });
        return r.response;
    });
    ipcMain.on("office-export-reply", (_e, id: number, payload: any) => { exportWaiters.get(id)?.(payload); exportWaiters.delete(id); });

    const cors = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-Chemable-Token",
        "Access-Control-Allow-Private-Network": "true",
    };
    const newSession = (data: string, source: string): Session => {
        const s: Session = { id: crypto.randomBytes(9).toString("base64url"), source: source.slice(0, 40), data,
                             win: null, seq: 0, last: null, closed: false, detached: false, waiters: new Set() };
        sessions.set(s.id, s);
        openEditWindow(opts, s);
        return s;
    };
    const text = (res: http.ServerResponse, code: number, body: string) => {
        res.writeHead(code, { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end(body);
    };
    const send = (res: http.ServerResponse, code: number, body: unknown) => {
        res.writeHead(code, { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(body));
    };

    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url ?? "/", "http://127.0.0.1");
            if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
            if (url.pathname === "/ping") return send(res, 200, { app: "chemable", version: app.getVersion() });
            if (req.headers["x-chemable-token"] !== cfg.token) return send(res, 403, { error: "bad token" });

            if (req.method === "POST" && url.pathname === "/edit") {
                const b = await readBody(req);
                const s = newSession(typeof b.data === "string" ? b.data : "", String(b.source || "Office"));
                return send(res, 200, { id: s.id });
            }
            // --- Word (VBA-Vorlage): Antworten als "key=value"-Zeilen, ohne lange Abfrage ---
            if (req.method === "POST" && url.pathname === "/word/edit") {
                // Zeile 1: Daten aus dem Dokument (Rückfall), Zeile 2: Name der Form, Rest: WordOpenXML
                const body = await readText(req);
                const a = body.indexOf("\n"), b = body.indexOf("\n", a + 1);
                if (a < 0 || b < 0) return text(res, 400, "error=bad request");
                const saved = body.slice(0, a).trim(), img = imageFromFlatOpc(body.slice(b + 1), body.slice(a + 1, b).trim());
                let data = img ? payloadJsonFromImage(img) : null;
                if (!validData(data)) data = validData(saved) ? saved : null;
                if (!data) return text(res, 200, "none=1");
                const s = newSession(data, "Word");
                let w = 0;
                try { w = Number(JSON.parse(data).widthMm) || 0; } catch { /* ohne Größe */ }
                return text(res, 200, `id=${s.id}\nwidthMm=${w}`);
            }
            if (req.method === "GET" && url.pathname === "/word/updates") {
                const s = sessions.get(url.searchParams.get("id") ?? "");
                if (!s) return text(res, 200, "seq=0\nclosed=1");
                const after = Number(url.searchParams.get("after") ?? 0);
                const lines = [`seq=${s.seq}`, `closed=${s.closed ? 1 : 0}`];
                if (s.last && s.last.seq > after) {
                    const dir = path.join(os.tmpdir(), "chemable-word");
                    fs.mkdirSync(dir, { recursive: true });
                    for (const f of fs.readdirSync(dir)) if (f.startsWith(s.id + "-")) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* in Benutzung */ } }
                    const file = path.join(dir, `${s.id}-${s.last.seq}.png`);
                    fs.writeFileSync(file, Buffer.from(s.last.png, "base64"));
                    lines.push(`png=${file}`, `widthMm=${s.last.widthMm}`, `heightMm=${s.last.heightMm}`, `data=${s.last.data}`);
                }
                return text(res, 200, lines.join("\n"));
            }
            if (req.method === "GET" && url.pathname === "/updates") {
                const s = sessions.get(url.searchParams.get("id") ?? "");
                if (!s) return send(res, 404, { error: "no such session", closed: true });
                const after = Number(url.searchParams.get("after") ?? 0);
                const answer = () => send(res, 200, { seq: s.seq, closed: s.closed, update: s.last && s.last.seq > after ? s.last : null });
                if (s.seq > after || s.closed) return answer();
                let done = false;
                const fire = () => { if (done) return; done = true; clearTimeout(t); s.waiters.delete(fire); answer(); };
                const t = setTimeout(fire, LONG_POLL_MS);
                s.waiters.add(fire);
                req.on("close", () => { if (!done) { done = true; clearTimeout(t); s.waiters.delete(fire); } });
                return;
            }
            if (req.method === "POST" && (url.pathname === "/close" || url.pathname === "/word/close")) {
                const s = sessions.get(url.searchParams.get("id") ?? "");
                if (s) { s.detached = true; s.win?.webContents.send("embed-detached"); }
                return send(res, 200, {});
            }
            // Bild aus dem Dokument (data:-URL): trägt es Chemable-Daten? → { data: JSON | null }
            if (req.method === "POST" && url.pathname === "/inspect") {
                const b = await readBody(req);
                const bytes = typeof b.image === "string" ? bytesFromDataUrl(b.image) : null;
                let data = bytes ? payloadJsonFromImage(bytes) : null;
                try { if (data && !Array.isArray(JSON.parse(data).atoms)) data = null; } catch { data = null; }
                return send(res, 200, { data });
            }
            // Verbindungsnummern für Word (experimentell): Zeilen "key<TAB>Name<TAB>Formel"
            if (req.method === "GET" && url.pathname === "/word/compounds") {
                const list: { key: string; name: string; formula: string }[] | null = await exportFromMain("office-compounds");
                if (!list) return text(res, 503, "error=no answer");
                return text(res, 200, list.map(c => [c.key, c.name, c.formula].map(v => v.replace(/[\t\r\n]/g, " ")).join("\t")).join("\n"));
            }
            if (req.method === "GET" && url.pathname === "/selection") {
                const p = await exportFromMain();
                return p ? send(res, 200, p) : send(res, 404, { error: "Nothing to insert – draw or select a structure in Chemable first." });
            }
            send(res, 404, { error: "unknown" });
        } catch (e) {
            if (!res.headersSent) send(res, 500, { error: String((e as Error).message ?? e) });
        }
    });
    server.on("error", (e: NodeJS.ErrnoException) => {
        status.running = false;
        status.error = e.code === "EADDRINUSE" ? `Port ${cfg.port} is in use (another Chemable running?)` : e.message;
        console.warn("Office bridge:", status.error);
    });
    server.listen(cfg.port, "127.0.0.1", () => { status.running = true; status.error = undefined; });
    return server;
}
