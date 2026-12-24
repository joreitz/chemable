// src/io/embed-session.ts
// Fenster für eine Struktur aus ONLYOFFICE oder LibreOffice (index.html?embed=<id>): Strg+S schickt Bild und
// Daten zurück ins Dokument, statt eine Datei zu speichern. Das Hauptfenster beantwortet außerdem
// "Aus Chemable einfügen" (Auswahl, sonst alles).
import { ipcRenderer } from "electron";
import { centerOn, resetZoom } from "../core/view";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { renderForOffice } from "../core/office-clipboard";
import { applyStyle } from "../core/embed-data";
import { applyDrawing, setTitleOverride } from "./project";
import { compoundEntries } from "./compound-list";

export const embedId = new URLSearchParams(location.search).get("embed");

// Hauptfenster: Auswahl (sonst alles) für "Aus Chemable einfügen"
export function initOfficeExport() {
    ipcRenderer.on("office-export", async (_e, reqId: number) => {
        let reply: any = null;
        try {
            const r = await renderForOffice();
            if (r?.payload) reply = { data: r.payload, png: r.png.toString("base64"), svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm };
        } catch (e) { console.warn("Export for Office failed:", e); }
        ipcRenderer.send("office-export-reply", reqId, reply);
    });
    // Verbindungsnummern für das Word-Add-in
    ipcRenderer.on("office-compounds", async (_e, reqId: number) => {
        let reply: any = [];
        try { reply = (await compoundEntries()).map(c => ({ key: c.key, name: c.name, formula: c.formula })); }
        catch (e) { console.warn("Compound list failed:", e); }
        ipcRenderer.send("office-export-reply", reqId, reply);
    });
}

export async function initEmbedSession(render: () => void) {
    const info: { data: string; source: string; detached: boolean } | null = await ipcRenderer.invoke("embed-get", embedId);
    const source = info?.source || "Office";
    let dirty = false, closing = false, detached = !!info?.detached, sentOnce = false;

    // Hinweisleiste oben
    const bar = document.createElement("div");
    bar.id = "embed-bar";
    bar.style.cssText = "position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:3000;display:flex;align-items:center;gap:10px;" +
        "padding:7px 8px 7px 14px;border-radius:10px;font:13px sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.15);";
    const msg = document.createElement("span");
    const btn = document.createElement("button");
    btn.textContent = "Update " + source;
    btn.style.cssText = "padding:5px 12px;border-radius:7px;border:none;background:#4f46e5;color:#fff;font-weight:600;cursor:pointer;font-size:12px;";
    btn.onclick = () => update();
    bar.append(msg, btn);
    document.body.appendChild(bar);
    const show = (text: string, tone: "info" | "ok" | "warn" = "info") => {
        msg.textContent = text;
        bar.style.background = tone === "warn" ? "#fff4e0" : tone === "ok" ? "#e8f7ee" : "#eef0ff";
        bar.style.color = tone === "warn" ? "#8a5300" : tone === "ok" ? "#1f6b3a" : "#2b2f6b";
        btn.style.display = detached ? "none" : "";
    };
    const idle = () => show(dirty ? `Editing for ${source} · Ctrl+S updates the document` : `Structure from ${source} · Ctrl+S updates the document`);

    setTitleOverride(`Structure for ${source} — Chemable`);

    // Struktur laden (gleicher Stil wie beim Einfügen) und in die Mitte holen
    if (info?.data) {
        try {
            const d = JSON.parse(info.data);
            applyStyle(d.style);
            applyDrawing(info.data, "embedded.chem");
            centerView();
        } catch (e) { show("Could not read the structure: " + (e as Error).message, "warn"); }
    }
    render();
    state.onChange(() => { if (!dirty) { dirty = true; idle(); } });
    idle();
    if (detached) show(`${source} is no longer connected – changes are not sent`, "warn");

    ipcRenderer.on("embed-detached", () => {
        detached = true;
        show(sentOnce ? `Sent to ${source}. Double-click the structure there to edit it again.` : `${source} closed the connection – changes are not sent`, sentOnce ? "ok" : "warn");
    });

    async function update(): Promise<boolean> {
        if (detached) { show(`${source} is no longer connected – changes are not sent`, "warn"); return false; }
        const r = await renderForOffice({ all: true });
        if (!r?.payload) { show("Nothing to send – draw a structure first", "warn"); return false; }
        const res = await ipcRenderer.invoke("embed-save", embedId, { data: r.payload, png: r.png.toString("base64"), svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm });
        if (!res?.ok) { detached = true; show(`${source} is no longer connected – changes are not sent`, "warn"); return false; }
        dirty = false; sentOnce = true;
        show(`Updated in ${source}`, "ok");
        setTimeout(() => { if (!dirty && !detached) idle(); }, 2500);
        return true;
    }

    // Strg+S (und Datei → Save) aktualisiert das Dokument; Speichern unter … bleibt eine .chem-Datei
    window.addEventListener("keydown", e => {
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s" || e.shiftKey) return;
        e.preventDefault(); e.stopImmediatePropagation();
        update();
    }, true);
    document.getElementById("btn-save")?.addEventListener("click", e => { e.stopImmediatePropagation(); update(); }, true);

    // Schließen mit nicht gesendeten Änderungen
    window.addEventListener("beforeunload", e => {
        if (!dirty || closing || detached) return;
        e.returnValue = false;
        setTimeout(async () => {
            const r: number = await ipcRenderer.invoke("ask-embed-close", source);
            if (r === 2 || (r === 0 && !(await update()))) return;
            closing = true;
            ipcRenderer.invoke("force-close");
        }, 0);
    });

    function centerView() {
        const xs = state.getAtoms().map(a => a.x).concat(state.getGraphics().flatMap((g: any) => [g.x1, g.x2]));
        const ys = state.getAtoms().map(a => a.y).concat(state.getGraphics().flatMap((g: any) => [g.y1, g.y2]));
        if (!xs.length) return;
        resetZoom();
        centerOn((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
    }
}
