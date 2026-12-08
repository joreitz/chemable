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
function exportFromMain(): Promise<any> {
    const w = mainWindow();
    if (!w) return Promise.resolve(null);
    const id = ++exportSeq;
    return new Promise(res => {
        const t = setTimeout(() => { exportWaiters.delete(id); res(null); }, 15000);
        exportWaiters.set(id, p => { clearTimeout(t); res(p); });
        w.webContents.send("office-export", id);
    });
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
                const s: Session = { id: crypto.randomBytes(9).toString("base64url"), source: String(b.source || "Office").slice(0, 40),
                                     data: typeof b.data === "string" ? b.data : "", win: null, seq: 0, last: null,
                                     closed: false, detached: false, waiters: new Set() };
                sessions.set(s.id, s);
                openEditWindow(opts, s);
                return send(res, 200, { id: s.id });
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
            if (req.method === "POST" && url.pathname === "/close") {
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
