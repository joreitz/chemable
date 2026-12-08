// src/ui/office-integration.ts
// Datei → Office integration…: installiert die Word-Vorlage, das ONLYOFFICE-Plugin und die LibreOffice-Erweiterung.
// Beide bekommen Port und Token der Brücke (und für LibreOffice den Startbefehl von Chemable) eingetragen.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFile } from "child_process";
import { ipcRenderer } from "electron";
import { zipSync } from "fflate";
import { wordTemplate } from "../io/word-template";

// "Chemable": OLE-Objekte (Einfügen, Doppelklick); "Chemable editing": Hintergrund-Plugin, macht mit Strg+V
// eingefügte Bilder per Doppelklick zu solchen Objekten
const OO_GUID = "{6C1F0A52-3B7E-4D0E-9A41-C2E5D7B83F19}";
const OO_EDIT_GUID = "{6C1F0A52-3B7E-4D0E-9A41-C2E5D7B83F1A}";
interface BridgeInfo { port: number; token: string; running: boolean; error?: string; launch: string[]; userData: string }

const officeDir = (sub: string) => path.join(__dirname, "..", "..", "office", sub);

function readTree(dir: string, base = dir, out: Record<string, Buffer> = {}): Record<string, Buffer> {
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) readTree(p, base, out);
        else out[path.relative(base, p).split(path.sep).join("/")] = fs.readFileSync(p);
    }
    return out;
}
const zip = (files: Record<string, Buffer>) =>
    Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(v)])), { level: 6 }));

const fill = (js: Buffer, b: BridgeInfo) => Buffer.from(js.toString("utf8").replace("%PORT%", String(b.port))
    .replace("%TOKEN%", b.token).replace("%OLE_GUID%", "asc." + OO_GUID), "utf8");
export function onlyofficeFiles(b: BridgeInfo): Record<string, Buffer> {
    const files = readTree(officeDir("onlyoffice"));
    files["code.js"] = fill(files["code.js"], b);
    return files;
}
export function onlyofficeEditFiles(b: BridgeInfo): Record<string, Buffer> {
    const files = readTree(officeDir("onlyoffice-edit"));
    files["code.js"] = fill(files["code.js"], b);
    for (const [k, v] of Object.entries(readTree(officeDir("onlyoffice")))) if (k.startsWith("resources/")) files[k] = v;
    return files;
}
export const onlyofficePlugins = (b: BridgeInfo) => [
    { guid: OO_GUID, files: onlyofficeFiles(b), archive: "Chemable.plugin" },
    { guid: OO_EDIT_GUID, files: onlyofficeEditFiles(b), archive: "Chemable editing.plugin" },
];
export function libreofficeOxt(b: BridgeInfo): Buffer {
    const files = readTree(officeDir("libreoffice"));
    const cfg = Buffer.from(JSON.stringify({ port: b.port, token: b.token, launch: b.launch }), "utf8").toString("base64");
    files["chemable_lo.py"] = Buffer.from(files["chemable_lo.py"].toString("utf8").replace("__CHEMABLE_CONFIG__", cfg), "utf8");
    return zip(files);
}

// Plugin-Ordner von ONLYOFFICE Desktop (pro Benutzer, wie AscDesktopEditor.GetInstallPlugins() ihn nennt);
// nur dort, wo ONLYOFFICE schon Daten hat
function onlyofficeBases(): string[] {
    const h = os.homedir();
    return process.platform === "win32"
        ? [path.join(process.env.LOCALAPPDATA || path.join(h, "AppData", "Local"), "ONLYOFFICE", "DesktopEditors")]
        : process.platform === "darwin"
        ? [path.join(h, "Library", "Application Support", "asc.onlyoffice.ONLYOFFICE")]
        : [path.join(h, ".local", "share", "onlyoffice", "desktopeditors"),
           path.join(h, ".var", "app", "org.onlyoffice.desktopeditors", "data", "onlyoffice", "desktopeditors")];
}
const onlyofficeTargets = () => onlyofficeBases().map(d => path.join(d, "data")).filter(d => fs.existsSync(d)).map(d => path.join(d, "sdkjs-plugins"));

export async function installOnlyOffice(b: BridgeInfo): Promise<{ folders: string[]; archive: string }> {
    const folders: string[] = [];
    const out = path.join(b.userData, "office");
    fs.mkdirSync(out, { recursive: true });
    for (const p of onlyofficePlugins(b)) {
        // frühere Version dieses Installers legte das Plugin unter Linux eine Ebene zu hoch ab
        for (const d of onlyofficeBases()) fs.rmSync(path.join(d, "sdkjs-plugins", p.guid), { recursive: true, force: true });
        for (const t of onlyofficeTargets()) {
            const dir = path.join(t, p.guid);
            fs.rmSync(dir, { recursive: true, force: true });
            for (const [rel, data] of Object.entries(p.files)) {
                fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
                fs.writeFileSync(path.join(dir, rel), data);
            }
            folders.push(dir);
        }
        // Für die Installation von Hand: Plugin Manager → My plugins → Install plugin manually
        fs.writeFileSync(path.join(out, p.archive), zip(p.files));
    }
    return { folders, archive: out };
}

function findUnopkg(): string[] | null {
    const exists = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
    const c: string[] = process.platform === "win32"
        ? ["ProgramFiles", "ProgramFiles(x86)"].map(v => process.env[v]).filter(Boolean).map(p => path.join(p!, "LibreOffice", "program", "unopkg.com"))
        : process.platform === "darwin" ? ["/Applications/LibreOffice.app/Contents/MacOS/unopkg"]
        : ["/usr/bin/unopkg", "/usr/lib/libreoffice/program/unopkg", "/usr/local/bin/unopkg",
           ...(() => { try { return fs.readdirSync("/opt").filter(d => /^libreoffice/i.test(d)).map(d => `/opt/${d}/program/unopkg`); } catch { return []; } })()];
    const hit = c.find(exists);
    if (hit) return [hit];
    if (process.platform === "linux" && fs.existsSync("/var/lib/flatpak/app/org.libreoffice.LibreOffice"))
        return ["flatpak", "run", "--command=unopkg", "org.libreoffice.LibreOffice"];
    return null;
}

export async function installLibreOffice(b: BridgeInfo): Promise<{ ok: boolean; how: string; oxt: string }> {
    const oxt = path.join(b.userData, "office", "chemable.oxt");
    fs.mkdirSync(path.dirname(oxt), { recursive: true });
    fs.writeFileSync(oxt, libreofficeOxt(b));
    const cmd = findUnopkg();
    if (cmd) {
        const r = await new Promise<{ ok: boolean; out: string }>(res =>
            execFile(cmd[0], [...cmd.slice(1), "add", "--force", "--suppress-license", oxt], { timeout: 120000 },
                (err, stdout, stderr) => res({ ok: !err, out: (stderr || stdout || (err?.message ?? "")).trim() })));
        if (r.ok) return { ok: true, how: "unopkg", oxt };
        console.warn("unopkg failed:", r.out);
    }
    // Sonst: Datei mit LibreOffice öffnen, der Erweiterungsmanager fragt nach
    await ipcRenderer.invoke("open-path", oxt);
    return { ok: true, how: "open", oxt };
}

// ------------------------------------------------------------------ Word (Windows)
// Globale Vorlage im STARTUP-Ordner: Word lädt sie bei jedem Start, Makros dort gelten als vertrauenswürdig.
export function wordTemplateFile(): Buffer {
    const dir = officeDir("word");
    return wordTemplate("Chemable", [
        { name: "ChemableMain", kind: "module", source: fs.readFileSync(path.join(dir, "ChemableMain.bas"), "utf8") },
        { name: "ChemableEvents", kind: "class", source: fs.readFileSync(path.join(dir, "ChemableEvents.cls"), "utf8") },
    ]);
}

// Word-Startordner: eigener Pfad aus den Word-Optionen, sonst der Standard
async function wordStartupDir(): Promise<string> {
    const def = path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Word", "STARTUP");
    const custom = await new Promise<string | null>(res => execFile("reg", ["query", "HKCU\\Software\\Microsoft\\Office\\16.0\\Word\\Options", "/v", "STARTUP-PATH"],
        { timeout: 5000, windowsHide: true }, (err, out) => {
            const m = !err && /STARTUP-PATH\s+REG_(?:EXPAND_)?SZ\s+(.+)/i.exec(out);
            res(m ? m[1].trim().replace(/%([^%]+)%/g, (_, v) => process.env[v] ?? "") : null);
        }));
    return custom && fs.existsSync(custom) ? custom : def;
}

export async function installWord(b: BridgeInfo): Promise<{ installed: string | null; folder: string }> {
    const folder = path.join(b.userData, "office", "word");
    fs.mkdirSync(folder, { recursive: true });
    const data = wordTemplateFile();
    fs.writeFileSync(path.join(folder, "Chemable.dotm"), data);
    // Quelltext daneben, zum Importieren von Hand (Visual Basic → File → Import File)
    for (const f of ["ChemableMain.bas", "ChemableEvents.cls"]) fs.copyFileSync(path.join(officeDir("word"), f), path.join(folder, f));
    if (process.platform !== "win32") return { installed: null, folder };
    const dir = await wordStartupDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, "Chemable.dotm");
    try { fs.writeFileSync(target, data); }
    catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EBUSY" || code === "EPERM") throw new Error("Word is using the add-in. Close Word, then install again.");
        throw e;
    }
    return { installed: target, folder };
}

// ------------------------------------------------------------------ Dialog
export function openOfficeDialog() {
    document.getElementById("chem-office-dialog")?.remove();
    const back = document.createElement("div");
    back.id = "chem-office-dialog";
    back.style.cssText = "position:fixed;inset:0;z-index:2950;background:rgba(40,44,52,0.35);display:flex;align-items:center;justify-content:center;";
    const box = document.createElement("div");
    box.style.cssText = "background:#fff;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,0.3);width:480px;font:13px sans-serif;color:#222;padding:16px 18px 14px;";
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    box.innerHTML = `
      <div style="font-weight:700;font-size:15px;">Office integration</div>
      <div style="color:#555;margin:4px 0 12px;line-height:1.45;">Copy a structure here, paste it with Ctrl+V and double-click it to edit it here. Ctrl+S in Chemable updates the document.</div>
      <div id="oi-status" style="font-size:12px;color:#666;margin-bottom:12px;"></div>
      <div class="oi-sec" style="border-top:1px solid #eee;padding:10px 0;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div><b>Word</b> <span style="color:#888;font-size:12px;">(Windows)</span><div style="color:#666;font-size:12px;margin-top:2px;">Ctrl+V. Edit: double-click the structure.</div></div>
          <button id="oi-wd" style="padding:5px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;white-space:nowrap;">Install add-in</button>
        </div>
        <div id="oi-wd-res" style="font-size:12px;margin-top:6px;line-height:1.4;"></div>
      </div>
      <div class="oi-sec" style="border-top:1px solid #eee;padding:10px 0;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div><b>ONLYOFFICE</b><div style="color:#666;font-size:12px;margin-top:2px;">Ctrl+V or Plugins → Chemable. Edit: double-click the structure.</div></div>
          <button id="oi-oo" style="padding:5px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;white-space:nowrap;">Install plugin</button>
        </div>
        <div id="oi-oo-res" style="font-size:12px;margin-top:6px;line-height:1.4;"></div>
      </div>
      <div class="oi-sec" style="border-top:1px solid #eee;padding:10px 0;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div><b>LibreOffice</b><div style="color:#666;font-size:12px;margin-top:2px;">Ctrl+V or Insert → Structure from Chemable. Edit: double-click the structure.</div></div>
          <button id="oi-lo" style="padding:5px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;white-space:nowrap;">Install extension</button>
        </div>
        <div id="oi-lo-res" style="font-size:12px;margin-top:6px;line-height:1.4;"></div>
      </div>
      <div style="display:flex;justify-content:flex-end;border-top:1px solid #eee;padding-top:10px;">
        <button id="oi-close" style="padding:5px 14px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;">Close</button>
      </div>`;
    back.appendChild(box);
    document.body.appendChild(back);
    const $ = (id: string) => box.querySelector("#" + id) as HTMLElement;
    const shut = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } };
    addEventListener("keydown", onKey, true);
    back.onclick = e => { if (e.target === back) shut(); };
    $("oi-close").onclick = shut;

    let info: BridgeInfo | null = null;
    ipcRenderer.invoke("office-bridge-info").then((b: BridgeInfo) => {
        info = b;
        $("oi-status").innerHTML = b.running
            ? `Connection ready (local port ${b.port}).`
            : `<span style="color:#b45309;">Connection not available: ${esc(b.error ?? "not started")}</span>`;
    });
    const busy = (btn: HTMLElement, on: boolean) => { (btn as HTMLButtonElement).disabled = on; btn.style.opacity = on ? "0.6" : ""; };

    $("oi-oo").onclick = async () => {
        if (!info) return;
        busy($("oi-oo"), true);
        try {
            const r = await installOnlyOffice(info);
            $("oi-oo-res").innerHTML = r.folders.length
                ? `<span style="color:#1f6b3a;">Installed.</span> Restart ONLYOFFICE.`
                : `ONLYOFFICE Desktop was not found. In ONLYOFFICE: Plugins → Plugin Manager → My plugins → Install plugin manually, once for each file in<br><code style="font-size:11px;">${esc(r.archive)}</code>`;
        } catch (e) { $("oi-oo-res").textContent = "Failed: " + (e as Error).message; }
        busy($("oi-oo"), false);
    };
    $("oi-wd").onclick = async () => {
        if (!info) return;
        busy($("oi-wd"), true);
        try {
            const r = await installWord(info);
            $("oi-wd-res").innerHTML = r.installed
                ? `<span style="color:#1f6b3a;">Installed.</span> Restart Word.`
                : `Word integration needs Windows. On the Windows PC, copy Chemable.dotm to %APPDATA%\\Microsoft\\Word\\STARTUP. The file is in<br><code style="font-size:11px;">${esc(r.folder)}</code>`;
        } catch (e) { $("oi-wd-res").textContent = "Failed: " + (e as Error).message; }
        busy($("oi-wd"), false);
    };
    $("oi-lo").onclick = async () => {
        if (!info) return;
        busy($("oi-lo"), true);
        $("oi-lo-res").textContent = "Installing…";
        try {
            const r = await installLibreOffice(info);
            $("oi-lo-res").innerHTML = r.how === "unopkg"
                ? `<span style="color:#1f6b3a;">Installed.</span> Restart LibreOffice (also quit it from the tray, if it runs there).`
                : `LibreOffice opens the extension – confirm the installation there, then restart LibreOffice.`;
        } catch (e) { $("oi-lo-res").textContent = "Failed: " + (e as Error).message; }
        busy($("oi-lo"), false);
    };
}
