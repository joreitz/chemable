// src/analytics/analytics-panel.ts
// Fenster "Analytics". Reiter "Overview": Tabelle Verbindung × Methode (was ist da, was fehlt).
// Reiter "Compound": links die Verbindungen, rechts die Messdaten der gewählten Verbindung – je Eintrag
// links die Datei (Spektrum, Klick ins Spektrum übernimmt Peaks), rechts Felder und Signaltabelle,
// darunter die fertige SI-Zeile. Dateien lassen sich hineinziehen; SI-Text wird in Einträge zerlegt.
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer, clipboard, webUtils } from "electron";
import { project, compoundKey, openTable, reloadOpenTable } from "../io/project";
import { compoundEntries } from "../io/compound-list";
import { generateSVG } from "../export";
import { uiState } from "../core/ui-state";
import { askText } from "../ui/prompt";
import { CompoundData, DataEntry, MethodDef, FieldDef, newId, AttachedFile } from "./model";
import { allMethods, methodById, onMethodsChanged } from "./methods";
import { lineHtml, htmlToText, dataParagraph, resolvedValues, eluentSettings, setEluentSettings, EluentSettings } from "./format";
import { parseSiText } from "./parse-text";
import { importPath, spectrumFor } from "./importers";
import { listData, loadData, saveData, filePath, removeFile, hasContent } from "./store";
import { openMethodEditor } from "./method-editor";
import { openLayoutEditor, openSiDocument, copyCompoundBlock, procedureSource, procedureFor } from "./si-document";
import { phrases, setPhrases, resetPhrases, yieldClause, Phrase } from "./si-phrases";
import { readTable, writeTable } from "../io/tables";
import { drawOverview, CompoundInfo } from "./overview";
import { matchIons, msTolerance, setMsTolerance, IonMatch } from "./mass";

const ROOT_ID = "chem-analytics";
const css = <T extends HTMLElement>(el: T, s: string) => { el.style.cssText = s; return el; };
function h<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag); if (style) el.style.cssText = style; if (text) el.textContent = text; return el;
}
const BTN = "padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#222;cursor:pointer;font-size:12px;white-space:nowrap;";
const BTN_P = "padding:4px 11px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;font-size:12px;white-space:nowrap;";
const INP = "padding:3px 6px;border:1px solid #d5d5d5;border-radius:5px;font-size:12px;box-sizing:border-box;min-width:0;";
const LINK = "color:#2a62d4;cursor:pointer;";
const fileUrl = (p: string) => "file://" + p.split(path.sep).map(encodeURIComponent).join("/") + "?t=" + Date.now();

let current: CompoundData | null = null;
let currentInfo: CompoundInfo | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 300);
}
function flush() {
    clearTimeout(saveTimer);
    if (current && (current.entries.length || hasFolder(current))) { try { saveData(current); } catch (e) { console.warn(e); } }
}
const hasFolder = (d: CompoundData) => { try { return fs.existsSync(filePath(d, "")); } catch { return false; } };

// Für Plugins und andere Module: Daten einer Verbindung (Name)
export function analyticsFor(name: string): CompoundData { return loadData(name); }

// Menü unter einem Knopf: Gruppen mit Einträgen
type MenuItem = { label: string; title?: string; fn: () => void };
function popMenu(anchor: HTMLElement, groups: { title?: string; items: MenuItem[] }[], alignRight = false) {
    document.getElementById("chem-ana-menu")?.remove();
    const r = anchor.getBoundingClientRect();
    const pos = alignRight ? `right:${Math.max(8, innerWidth - r.right)}px;` : `left:${r.left}px;`;
    const menu = h("div", `position:fixed;${pos}top:${r.bottom + 4}px;z-index:2800;background:#fff;border:1px solid #ddd;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.18);padding:5px;max-height:70vh;overflow:auto;min-width:180px;font-size:13px;`);
    menu.id = "chem-ana-menu";
    for (const g of groups) {
        if (g.title) menu.appendChild(h("div", "font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#888;padding:6px 8px 2px;", g.title));
        for (const it of g.items) {
            const el = h("div", "padding:4px 10px;border-radius:5px;cursor:pointer;white-space:nowrap;", it.label);
            if (it.title) el.title = it.title;
            el.onmouseenter = () => el.style.background = "#eef2fc"; el.onmouseleave = () => el.style.background = "";
            el.onclick = () => { close(); it.fn(); };
            menu.appendChild(el);
        }
    }
    document.body.appendChild(menu);
    const close = () => { menu.remove(); removeEventListener("mousedown", off, true); };
    const off = (ev: MouseEvent) => { if (!menu.contains(ev.target as Node)) close(); };
    setTimeout(() => addEventListener("mousedown", off, true), 0);
}
function methodGroups(pick: (m: MethodDef) => void) {
    const groups = new Map<string, MethodDef[]>();
    for (const m of allMethods()) { const g = m.custom ? "Your methods" : m.group ?? "Other"; groups.set(g, [...(groups.get(g) ?? []), m]); }
    return [...groups].map(([title, ms]) => ({ title, items: ms.map(m => ({ label: m.label, fn: () => pick(m) })) }));
}

let view: "overview" | "compound" = "overview";

// name: Verbindung direkt öffnen; method: zu diesem Eintrag springen (wird angelegt, wenn es keinen gibt)
export async function openAnalytics(name?: string, method?: string) {
    if (!project.dir) { alert("Analytics are stored in the project folder. Open a folder first (File → Open Folder)."); return; }
    document.getElementById(ROOT_ID)?.remove();
    const back = h("div", "position:fixed;inset:0;z-index:2500;background:rgba(30,34,42,0.45);display:flex;align-items:stretch;justify-content:center;padding:28px;box-sizing:border-box;");
    back.id = ROOT_ID;
    const win = h("div", "flex:1;max-width:1320px;display:flex;flex-direction:column;background:#f6f7f9;border-radius:12px;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,0.3);font:13px 'Segoe UI',Arial,sans-serif;color:#222;");
    const top = h("div", "display:flex;align-items:center;gap:8px;padding:10px 14px;background:#fff;border-bottom:1px solid #e3e3e3;");
    const title = h("div", "font-size:15px;font-weight:700;margin-right:10px;", "Analytics");
    const close = () => { flush(); back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Escape" || document.getElementById("chem-prompt")) return;
        // Esc in einem Feld: nur das Feld verlassen
        const a = document.activeElement as HTMLElement | null;
        if (a && back.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { e.stopPropagation(); a.blur(); return; }
        if (document.getElementById("chem-ana-zoom")) return;
        e.stopPropagation(); close();
    };
    addEventListener("keydown", onKey, true);
    // Reiter
    const tabs = h("div", "display:flex;background:#eef0f4;border-radius:7px;padding:2px;margin-right:auto;");
    const tab = (label: string, v: typeof view) => {
        const t = h("button", "padding:4px 14px;border:none;border-radius:5px;font-size:12.5px;cursor:pointer;", label);
        t.onclick = () => { flush(); view = v; draw(); };
        tabs.appendChild(t);
        return t;
    };
    const tOv = tab("Overview", "overview"), tCp = tab("Compound", "compound");
    tOv.title = "Which analytics are there for which compound";
    const b = (label: string, tip: string, fn: () => void, primary = false) => { const x = h("button", primary ? BTN_P : BTN, label); x.title = tip; x.onclick = fn; return x; };
    top.append(title, tabs,
        b("Methods…", "Built-in methods and your own: fields, columns, pictures and the SI line", () => openMethodEditor()),
        b("Style…", "How the data lines look (presets, decimals, order) and the layout of the SI", () => openLayoutEditor()),
        b("SI document…", "All compounds with data, laid out for the SI – print, PDF or copy to Word", () => { flush(); openSiDocument(); }, true),
        b("×", "Close (Esc)", close));
    const body = h("div", "flex:1;display:flex;min-height:0;");
    win.append(top, body);
    back.appendChild(win);
    back.onmousedown = e => { if (e.target === back) close(); };
    document.body.appendChild(back);

    // Verbindungen: benannte Strukturen des Projekts + alles mit Daten
    const entries = await compoundEntries();
    const infos = new Map<string, CompoundInfo>();
    for (const e of entries) infos.set(compoundKey(e.name), { name: e.name, formula: e.formula, mw: e.mw, key: e.key, compound: e.compound });
    for (const d of listData()) if (!infos.has(compoundKey(d.compound))) infos.set(compoundKey(d.compound), { name: d.compound, formula: d.formula ?? "", mw: null, key: d.key });
    const list = [...infos.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    let focusMethod = method;
    const openCompound = (c: CompoundInfo, m?: string) => { flush(); currentInfo = c; focusMethod = m; view = "compound"; draw(); };
    if (name) { currentInfo = list.find(c => compoundKey(c.name) === compoundKey(name)) ?? currentInfo; view = "compound"; }
    if (currentInfo && !list.some(c => compoundKey(c.name) === compoundKey(currentInfo!.name))) currentInfo = null;

    function draw() {
        for (const [t, v] of [[tOv, "overview"], [tCp, "compound"]] as const)
            t.style.cssText += v === view ? "background:#fff;color:#222;font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,0.12);" : "background:transparent;color:#555;font-weight:400;box-shadow:none;";
        body.innerHTML = "";
        if (view === "overview") {
            const main = h("div", "flex:1;overflow:auto;padding:14px 18px;min-width:0;");
            body.appendChild(main);
            drawOverview(main, list, openCompound);
            return;
        }
        const side = h("div", "width:200px;flex:none;overflow:auto;background:#fff;border-right:1px solid #e3e3e3;padding:8px;");
        const main = h("div", "flex:1;overflow:auto;padding:14px 18px;min-width:0;");
        body.append(side, main);
        const counts = new Map(listData().map(d => [compoundKey(d.compound), d.entries.length] as [string, number]));
        const drawSide = () => {
            side.innerHTML = "";
            if (!list.length) side.appendChild(h("div", "color:#888;font-size:12px;padding:4px;", "No named structures yet. Name structures in Structures, then add their data here."));
            for (const c of list) {
                const row = h("div", `display:flex;align-items:center;gap:6px;padding:5px 7px;border-radius:6px;cursor:pointer;${currentInfo && compoundKey(currentInfo.name) === compoundKey(c.name) ? "background:#e8eefc;" : ""}`);
                row.append(h("span", "font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", c.name),
                           h("span", "font-size:11px;color:#888;", String(counts.get(compoundKey(c.name)) || "")));
                row.onclick = () => { flush(); select(c); };
                side.appendChild(row);
            }
        };
        const select = (c: CompoundInfo, m?: string) => {
            currentInfo = c;
            current = loadData(c.name, c.key);
            current.key = c.key ?? current.key;
            if (c.formula) current.formula = c.formula;
            const o = c.compound?.occurrences.find(q => q.smiles); if (o?.smiles) current.smiles = o.smiles;
            let focusId: string | undefined;
            if (m) {
                let e = current.entries.find(q => q.method === m);
                if (!e) { e = { id: newId(), method: m, values: {}, files: [], created: Date.now() }; current.entries.push(e); scheduleSave(); }
                focusId = e.id;
            }
            drawSide();
            drawMain(main, () => { counts.set(compoundKey(c.name), current?.entries.length ?? 0); drawSide(); }, focusId);
        };
        const want = currentInfo ?? list[0];
        if (want) select(want, focusMethod); else { drawSide(); main.appendChild(h("div", "color:#777;", "Choose a compound on the left.")); }
        focusMethod = undefined;
    }
    draw();
}

// --- rechte Seite: eine Verbindung ---
function drawMain(main: HTMLElement, onCount: () => void, focusId?: string) {
    const d = current!, info = currentInfo!;
    main.innerHTML = "";
    // Kopf: Bild, Name, Formel, Werkzeuge
    const head = h("div", "display:flex;gap:14px;align-items:center;margin-bottom:12px;");
    const occ = info.compound?.occurrences.find(q => q.atoms.length);
    if (occ) {
        const svg = generateSVG(occ.atoms, occ.bonds, new Set(occ.atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
        const img = h("img", "max-width:150px;max-height:100px;background:#fff;border:1px solid #e3e3e3;border-radius:8px;padding:4px;");
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        head.appendChild(img);
    }
    const t = h("div", "margin-right:auto;");
    t.append(h("div", "font-size:18px;font-weight:700;", info.name),
             h("div", "color:#555;margin-top:2px;", [info.formula, info.mw != null ? `${info.mw.toFixed(2)} g/mol` : ""].filter(Boolean).join(" · ")));
    const status = h("div", "color:#2a7a4f;font-size:12px;margin-top:4px;min-height:15px;");
    t.appendChild(status);
    head.appendChild(t);

    const tools = h("div", "display:flex;gap:6px;align-items:center;align-self:flex-start;");
    const add = h("button", BTN_P, "+ Add data ▾");
    add.onclick = () => popMenu(add, methodGroups(m => { d.entries.push({ id: newId(), method: m.id, values: {}, files: [], created: Date.now() }); changed(); }));
    const imp = h("button", BTN, "Import ▾");
    imp.title = "Spectra and raw data, TopSpin folders or text from MestReNova – or drop files here";
    imp.onclick = () => popMenu(imp, [{ items: [
        { label: "Files…", title: "JCAMP-DX (.jdx), EPR (.DSC/.DTA), CSV/TXT spectra, PDF, PNG/JPG, MestReNova (.mnova, attached)",
          fn: async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false); if (ps) await importFiles(ps); } },
        { label: "TopSpin folder…", title: "A Bruker experiment folder (e.g. …/10) with processed data: 1D and 2D spectra, parameters and peak list",
          fn: async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", true); if (ps) await importFiles(ps); } },
        { label: "Paste SI text…", title: "Lines like \"1H NMR (400 MHz, CDCl3) δ 7.26 (d, J = 8.0 Hz, 2H) …\" from MestReNova, TopSpin or an SI", fn: pasteText },
    ] }]);
    const copy = h("button", BTN, "Copy ▾");
    copy.title = "Copy the analytics of this compound for your thesis or SI";
    copy.onclick = () => popMenu(copy, [{ items: [
        { label: "Block (as set in Style)", title: "Heading, structure, procedure and data lines as laid out in Style – paste into Word",
          fn: async () => { flush(); status.textContent = await copyCompoundBlock(info.name) ? "Block copied ✓" : "No data to copy"; } },
        { label: "Data lines only", title: "All SI lines of this compound in one paragraph",
          fn: () => { const html = dataParagraph(d.entries, { formula: info.formula }); clipboard.write({ html, text: htmlToText(html.replace(/<br>/g, "\n")) }); status.textContent = html ? "Copied ✓" : "No data to copy"; } },
    ] }], true);
    tools.append(add, imp, copy);
    head.appendChild(tools);
    main.appendChild(head);

    const cards = h("div", "display:flex;flex-direction:column;gap:10px;");
    main.appendChild(cards);

    const changed = (redraw = true) => { scheduleSave(); if (redraw) { drawCards(); onCount(); } };
    const say = (msg: string, warn = false) => { status.style.color = warn ? "#b45309" : "#2a7a4f"; status.textContent = msg; };

    async function pasteText() {
        const txt = await askText({ title: "Paste SI text", multiline: true, value: clipboard.readText().slice(0, 20000),
            hint: "NMR (any nucleus, 2D), IR, HRMS, MS, UV/Vis, mp, Rf, [α], elemental analysis. Each part becomes an entry you can edit.", ok: "Add" });
        if (!txt) return;
        const found = parseSiText(txt);
        if (!found.length) { say("Nothing recognized", true); return; }
        for (const f of found) {
            // leere ("gemessen") Einträge derselben Methode füllen statt doppelt anzulegen
            const empty = d.entries.find(q => q.method === f.method && !hasContent(q));
            if (empty) empty.values = f.values;
            else d.entries.push({ id: newId(), method: f.method, values: f.values, files: [], created: Date.now() });
        }
        changed(); say(`${found.length} entries added ✓`);
    }

    async function importFiles(paths: string[], into?: DataEntry) {
        for (const p of paths) {
            say(`Reading ${path.basename(p)}…`);
            try {
                const r = await importPath(d, p);
                let e = into;
                if (!e) {
                    let mid = r.method;
                    if (!mid) mid = (await pickMethod(`Which measurement is ${path.basename(p)}?`))?.id;
                    if (!mid) { removeFile(d, r.file.file); if (r.file.preview && r.file.preview !== r.file.file) removeFile(d, r.file.preview); continue; }
                    // in einen Eintrag derselben Methode ohne Datei, sonst neu
                    e = d.entries.find(q => q.method === mid && !q.files.length);
                    if (!e) { e = { id: newId(), method: mid, values: {}, files: [], created: Date.now() }; d.entries.push(e); }
                }
                for (const [k, v] of Object.entries(r.values)) {
                    const cur = e.values[k];
                    const empty = cur == null || (typeof cur === "string" ? !cur.trim() : !cur.some(row => row.some(c => c?.trim())));
                    if (empty && v && (typeof v === "string" ? v.trim() : v.length)) e.values[k] = v;
                }
                e.files.push(r.file);
                say(r.message ?? `${path.basename(p)} added ✓`);
            } catch (err) { say((err as Error).message, true); }
        }
        changed();
    }
    const pathsOf = (ev: DragEvent) => [...(ev.dataTransfer?.files ?? [])].map(f => webUtils?.getPathForFile ? webUtils.getPathForFile(f) : (f as any).path).filter(Boolean) as string[];
    main.ondragover = ev => { ev.preventDefault(); main.style.outline = "2px dashed #3d6be0"; main.style.outlineOffset = "-6px"; };
    main.ondragleave = ev => { if (!main.contains(ev.relatedTarget as Node)) main.style.outline = ""; };
    main.ondrop = ev => { ev.preventDefault(); main.style.outline = ""; const ps = pathsOf(ev); if (ps.length) importFiles(ps); };

    function drawCards() {
        cards.innerHTML = "";
        cards.appendChild(procedureCard(d, changed, say));
        if (!d.entries.length) cards.appendChild(h("div", "color:#888;padding:10px 2px;line-height:1.6;",
            "No data yet. Add a measurement, import a file or paste the SI text – or drop spectra, PDFs or a TopSpin folder anywhere here."));
        d.entries.forEach((e, idx) => cards.appendChild(card(e, idx)));
    }

    function card(e: DataEntry, idx: number): HTMLElement {
        const m = methodById(e.method) ?? { id: e.method, label: e.method + " (unknown method)", fields: [], line: "" };
        const box = h("div", `background:#fff;border:1px solid ${e.id === focusId ? "#3d6be0" : "#e1e4ea"};border-radius:9px;padding:10px 12px;`);
        box.dataset.entry = e.id;
        const top = h("div", "display:flex;align-items:center;gap:8px;margin-bottom:8px;");
        top.appendChild(h("div", "font-weight:700;font-size:14px;", m.label));
        if (e.hidden) top.appendChild(h("span", "font-size:11px;color:#888;border:1px solid #ddd;border-radius:9px;padding:0 7px;", "not in SI"));
        if (!hasContent(e)) top.appendChild(h("span", "font-size:11px;color:#c27c0e;", "measured – no data yet"));
        top.appendChild(h("span", "flex:1;"));
        const more = h("button", BTN + "padding:2px 8px;", "⋯"); more.title = "More";
        more.onclick = () => popMenu(more, [{ items: [
            { label: e.hidden ? "Include in SI" : "Leave out of SI", fn: () => { e.hidden = !e.hidden; changed(); } },
            { label: "Delete…", fn: () => {
                // zweiter Klick bestätigt
                const orig = more.onclick;
                more.textContent = "Delete?"; more.style.color = "#b42318"; more.style.borderColor = "#e3a4a0";
                more.onclick = () => {
                    for (const f of e.files) { removeFile(d, f.file); if (f.preview && f.preview !== f.file) removeFile(d, f.preview); }
                    d.entries.splice(idx, 1); changed();
                };
                setTimeout(() => { more.textContent = "⋯"; more.style.color = ""; more.style.borderColor = "#ccc"; more.onclick = orig; }, 2500);
            } },
        ] }], true);
        top.appendChild(more);
        box.appendChild(top);

        // Felder (rechts) und Dateien (links, bei Spektren)
        const lineEl = h("div", "");
        const refreshLine = () => {
            const html = m.line ? lineHtml(m, e, { formula: currentInfo?.formula }) : "";
            lineEl.innerHTML = html || "<span style='color:#aaa'>Fill in the fields to get the SI line.</span>";
        };
        const fieldsEl = h("div", "min-width:0;");
        const grid = h("div", "display:flex;flex-wrap:wrap;gap:8px 14px;align-items:flex-end;");
        fieldsEl.appendChild(grid);
        let tablePicker: ((x: number) => void) | null = null;
        const auto = resolvedAuto(m, e);
        const inputs = new Map<string, HTMLInputElement>();
        // Berechnete Felder (Ionenformel, m/z …) neu vorschlagen, wenn sich etwas ändert
        const refreshAuto = () => {
            const a = resolvedAuto(m, e);
            for (const f of m.fields) { const i = inputs.get(f.key); if (i && f.auto) i.placeholder = typeof a[f.key] === "string" && a[f.key] ? a[f.key] as string : f.placeholder ?? ""; }
            msHint?.();
        };
        let msHint: (() => void) | null = null;
        for (const f of m.fields) {
            if (f.type === "image") continue;
            if (f.type === "table") {
                const te = tableEditor(f, e, () => { refreshLine(); scheduleSave(); });
                fieldsEl.appendChild(te.el);
                if (!tablePicker) tablePicker = te.addValue;
                continue;
            }
            const wrap = h("label", "display:flex;flex-direction:column;gap:2px;font-size:11px;color:#666;");
            wrap.appendChild(document.createTextNode(f.label + (f.unit ? ` (${f.unit})` : "")));
            const inp = h("input", INP + `width:${f.type === "number" ? 80 : /formula|found|calcd|g$|text|eluent|title/.test(f.key) ? 200 : 130}px;`);
            inp.value = typeof e.values[f.key] === "string" ? e.values[f.key] as string : "";
            const a = auto[f.key];
            inp.placeholder = f.auto && typeof a === "string" && a ? a : f.placeholder ?? "";
            if (f.auto) inp.title = "Leave empty to calculate it from the structure";
            if (f.options?.length) {
                const dl = h("datalist"); dl.id = `dl-${e.id}-${f.key}`;
                for (const o of f.options) { const op = h("option"); op.value = o; dl.appendChild(op); }
                wrap.appendChild(dl); inp.setAttribute("list", dl.id);
            }
            inp.oninput = () => { e.values[f.key] = inp.value; refreshAuto(); refreshLine(); scheduleSave(); };
            inputs.set(f.key, inp);
            wrap.appendChild(inp);
            if (f.key === "eluent") wrap.appendChild(eluentLink(() => { refreshLine(); }));
            grid.appendChild(wrap);
        }
        if (inputs.has("found") && inputs.has("ion")) msHint = massInterpreter(m, e, inputs, fieldsEl, () => { refreshAuto(); refreshLine(); scheduleSave(); });
        msHint?.();
        const spectral = m.fields.some(f => f.type === "table" || f.type === "image") || e.files.length > 0;
        if (spectral) {
            const two = h("div", "display:grid;grid-template-columns:minmax(240px, 40%) minmax(0, 1fr);gap:16px;align-items:start;");
            two.append(filePane(e, tablePicker, m), fieldsEl);
            box.appendChild(two);
        } else {
            box.appendChild(fieldsEl);
            const att = h("a", LINK + "font-size:11.5px;display:inline-block;margin-top:6px;", "Attach file");
            att.onclick = async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false); if (ps) await importFiles(ps, e); };
            box.appendChild(att);
        }
        box.ondrop = ev => { ev.preventDefault(); ev.stopPropagation(); main.style.outline = ""; const ps = pathsOf(ev); if (ps.length) importFiles(ps, e); };
        box.ondragover = ev => { ev.preventDefault(); };

        // SI-Zeile
        const lineRow = h("div", "display:flex;gap:8px;align-items:flex-start;margin-top:10px;padding-top:8px;border-top:1px solid #eee;");
        css(lineEl, "flex:1;font-family:'Times New Roman',serif;font-size:13.5px;line-height:1.45;");
        const cp = h("a", LINK + "font-size:12px;white-space:nowrap;", "Copy");
        cp.title = "Copy this SI line";
        cp.onclick = () => { const html = lineHtml(m, e, { formula: currentInfo?.formula }); clipboard.write({ html: html + ".", text: htmlToText(html) + "." }); cp.textContent = "Copied ✓"; setTimeout(() => cp.textContent = "Copy", 1500); };
        lineRow.append(lineEl, cp);
        box.appendChild(lineRow);
        refreshLine();
        if (e.id === focusId) setTimeout(() => { box.scrollIntoView({ block: "center" }); (box.querySelector("input") as HTMLInputElement | null)?.focus(); }, 0);
        return box;
    }

    // Dateien eines Eintrags: erstes Spektrum groß, weitere klein; leer: Fläche zum Ablegen
    function filePane(e: DataEntry, addValue: ((x: number) => void) | null, m: MethodDef): HTMLElement {
        const pane = h("div", "display:flex;flex-direction:column;gap:6px;min-width:0;");
        const attach = async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false); if (ps) await importFiles(ps, e); };
        if (!e.files.length) {
            const dz = h("div", "border:1.5px dashed #c9cfdb;border-radius:8px;padding:22px 10px;text-align:center;color:#888;font-size:12px;cursor:pointer;line-height:1.5;",
                "Drop the spectrum here\nor click to attach");
            dz.style.whiteSpace = "pre-line";
            dz.title = "JCAMP-DX, TopSpin folder, PDF, picture, CSV, MestReNova file";
            dz.onclick = attach;
            pane.appendChild(dz);
            return pane;
        }
        const remove = (f: AttachedFile) => {
            removeFile(d, f.file); if (f.preview && f.preview !== f.file) removeFile(d, f.preview);
            e.files = e.files.filter(q => q !== f); changed();
        };
        const main_ = e.files.find(f => f.preview) ?? e.files[0];
        const big = h("div", "border:1px solid #e3e3e3;border-radius:7px;background:#fff;overflow:hidden;");
        let spec: ReturnType<typeof spectrumFor> | undefined;
        const spectrum = () => spec === undefined ? (spec = spectrumFor(filePath(d, main_))) : spec;
        if (main_.preview) {
            const img = h("img", "display:block;width:100%;max-height:240px;object-fit:contain;cursor:zoom-in;");
            img.src = fileUrl(filePath(d, main_.preview));
            img.title = "Enlarge";
            img.onclick = () => zoom(filePath(d, main_.preview!), main_.caption ?? main_.file);
            big.appendChild(img);
        }
        const row = h("div", "display:flex;align-items:center;gap:8px;padding:3px 7px;font-size:11px;border-top:1px solid #f0f0f0;");
        const nm = h("span", "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#333;", main_.file);
        nm.title = `${main_.file}\nfrom ${main_.original}`;
        row.appendChild(nm);
        // Peaks aus dem Spektrum übernehmen (1D-Rohdaten und eine Tabelle mit Zahlen in der ersten Spalte)
        if (addValue && /^(jcamp|bruker|csv)$/.test(main_.kind)) {
            const pick = h("a", LINK, "Pick peaks");
            pick.title = "Open the spectrum and click peaks to add them to the table";
            pick.onclick = () => {
                const s = spectrum();
                if (!s || s.kind !== "1d" || !main_.preview) { say("This file has no 1D spectrum to pick from.", true); return; }
                zoom(filePath(d, main_.preview), main_.caption ?? main_.file, { s, add: addValue, method: m });
            };
            row.appendChild(pick);
        }
        const open = h("a", LINK, "Open"); open.title = "Open with the default program"; open.onclick = () => ipcRenderer.invoke("open-path", filePath(d, main_));
        const rm = h("a", "color:#b42318;cursor:pointer;", "×"); rm.title = "Remove the file"; rm.onclick = () => remove(main_);
        row.append(open, rm);
        big.appendChild(row);
        pane.appendChild(big);
        const rest = e.files.filter(f => f !== main_);
        if (rest.length) {
            const small = h("div", "display:flex;flex-wrap:wrap;gap:4px 10px;font-size:11px;");
            for (const f of rest) {
                const it = h("span", "display:inline-flex;gap:5px;align-items:center;max-width:100%;");
                const a = h("a", LINK + "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px;", f.file);
                a.title = f.preview ? "Enlarge" : "Open with the default program";
                a.onclick = () => f.preview ? zoom(filePath(d, f.preview), f.caption ?? f.file) : ipcRenderer.invoke("open-path", filePath(d, f));
                const x = h("a", "color:#b42318;cursor:pointer;", "×"); x.title = "Remove the file"; x.onclick = () => remove(f);
                it.append(a, x); small.appendChild(it);
            }
            pane.appendChild(small);
        }
        const more = h("a", LINK + "font-size:11.5px;", "+ Add file"); more.onclick = attach;
        pane.appendChild(more);
        return pane;
    }

    drawCards();
}

// --- Durchführung fürs SI: aus welcher Ansatztabelle, wie sieht die Verbindung aus, was wird gedruckt ---
function procedureCard(d: CompoundData, changed: (redraw?: boolean) => void, say: (m: string, warn?: boolean) => void): HTMLElement {
    const box = h("div", "background:#fff;border:1px solid #e1e4ea;border-radius:9px;padding:10px 12px;");
    const top = h("div", "display:flex;align-items:center;gap:8px;margin-bottom:8px;");
    top.append(h("div", "font-weight:700;font-size:14px;", "Procedure"),
               h("span", "font-size:11px;color:#888;", "printed in the SI before the data lines"), h("span", "flex:1;"));
    box.appendChild(top);

    const { all, chosen } = procedureSource(d);
    if (!all.length) {
        box.appendChild(h("div", "color:#888;line-height:1.6;",
            `No reaction table makes ${d.compound}. Name the product row of a table "${d.compound}" – its procedure then goes into the SI.`));
        return box;
    }

    // Aus welcher Reaktion? (mehrere Tabellen können dieselbe Verbindung liefern)
    const row1 = h("div", "display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;");
    row1.appendChild(h("span", "color:#555;", "From"));
    const sel = h("select", INP + "max-width:260px;") as HTMLSelectElement;
    for (const c of all) {
        const o = h("option"); o.value = c.file;
        o.textContent = c.title + (c.si ? " · SI" : "") + (c.yieldPct != null ? ` · ${c.yieldPct.toFixed(0)} %` : "");
        sel.appendChild(o);
    }
    sel.value = chosen?.file ?? "";
    sel.disabled = all.length < 2;
    sel.title = all.length < 2 ? "The only reaction table with this compound as the product"
                               : "Several tables make this compound – this one is printed";
    sel.onchange = () => {
        d.procedureFrom = project.dir ? path.relative(project.dir, sel.value) : sel.value;
        changed();
    };
    row1.appendChild(sel);
    const open = h("a", LINK, "Open table");
    open.onclick = () => { const f = sel.value; if (f) openTable(f); };
    row1.appendChild(open);
    row1.appendChild(h("span", "flex:1;"));
    const edit = h("button", BTN, "Edit SI procedure…");
    row1.appendChild(edit);
    box.appendChild(row1);

    // Aussehen: steht als {appearance} im Satz
    const row2 = h("div", "display:flex;align-items:center;gap:8px;margin-bottom:8px;");
    row2.appendChild(h("span", "color:#555;", "Appearance"));
    const app = h("input", INP + "width:220px;") as HTMLInputElement;
    app.value = d.appearance ?? ""; app.placeholder = "colourless oil";
    app.title = "Goes into the procedure where {appearance} stands";
    row2.appendChild(app);
    box.appendChild(row2);

    const view = h("div", "font-size:12px;line-height:1.55;color:#333;background:#f6f7f9;border-radius:6px;padding:6px 8px;white-space:pre-wrap;");
    box.appendChild(view);
    const foot = h("div", "display:flex;align-items:center;gap:8px;margin-top:6px;font-size:11px;color:#8a93a0;");
    box.appendChild(foot);

    const show = () => {
        const t = procedureFor(d).text;
        view.textContent = t || "No procedure yet.";
        view.style.color = t ? "#333" : "#999";
        foot.innerHTML = "";
        let source = "";
        try { const tb = readTable(sel.value); source = tb.si?.trim() ? "from the SI procedure of the table" : tb.notes.trim() ? "from the lab procedure of the table" : "the table has no procedure yet"; }
        catch { source = ""; }
        foot.appendChild(h("span", "", source));
        foot.appendChild(h("span", "flex:1;"));
        const ph = h("a", LINK, "Phrases…");
        ph.title = "Short steps that become sentences: MgSO4, brine, column, extract …";
        ph.onclick = () => editPhrases(show);
        foot.appendChild(ph);
    };
    app.oninput = () => { d.appearance = app.value; changed(false); show(); };

    edit.title = "Write the steps for the SI. Short steps become sentences; placeholders ({P.m} mg) are filled from the table.";
    edit.onclick = async () => {
        reloadOpenTable(sel.value);              // offene Änderungen der Tabelle erst wegschreiben
        let tb; try { tb = readTable(sel.value); } catch { say("Could not read the table.", true); return; }
        const keys = phrases().map(p => p.key).join(", ");
        const v = await askText({
            title: `SI procedure · ${tb.title}`, multiline: true, allowEmpty: true, ok: "Save",
            value: tb.si ?? "", placeholder: "MgSO4 / brine, column 10:1",
            hint: `Short steps become sentences (${keys}); everything else stays as you write it. Amounts come from the ` +
                  `table: {P} {P.m} mg {P.n} mmol {P.yield} %, {SM} {SM.m} mg; {appearance} is the field above. ` +
                  `Leave empty to print the lab procedure instead.`,
        });
        if (v === null) return;
        // Während der Dialog offen war, kann an der Tabelle weitergearbeitet worden sein: frisch lesen und
        // nur die SI-Durchführung ändern, sonst fällt die Arbeit der letzten Minute wieder weg
        reloadOpenTable(sel.value);
        let cur = tb;
        try { cur = readTable(sel.value); } catch { /* dann eben der Stand von vorhin */ }
        try { writeTable(sel.value, { ...cur, si: v.trim() }); } catch { say("Could not save the table.", true); return; }
        reloadOpenTable(sel.value);              // falls die Tabelle unten offen ist
        say("SI procedure saved ✓");
        show();
    };
    show();
    return box;
}

/** Die Bausteine bearbeiten: je Zeile "Schlüssel = Satz". */
async function editPhrases(done: () => void) {
    const text = [...phrases().map(p => `${p.key} = ${p.text}`), `{yield} = ${yieldClause()}`].join("\n");
    const v = await askText({
        title: "SI phrases", multiline: true, allowEmpty: true, ok: "Save", value: text,
        hint: "One per line: short step = sentence. {arg} is what you write after the step, {eluent} runs it through the " +
              "Rf shortcuts, [ … ] falls away without an argument, {yield} is the last line. Amounts from the table " +
              "({P.m} mg) and {appearance} stay as they are. Empty line list: back to the standard phrases.",
    });
    if (v === null) return;
    if (!v.trim()) { resetPhrases(); done(); return; }
    const list: Phrase[] = [];
    let y: string | undefined;
    for (const line of v.split(/\r?\n/)) {
        const m = /^\s*([^=]+?)\s*=\s*(.*?)\s*$/.exec(line);
        if (!m || !m[2]) continue;
        if (m[1].trim() === "{yield}") y = m[2];              // die Ausbeute, die {yield} in einen Satz setzt
        else list.push({ key: m[1], text: m[2] });
    }
    setPhrases(list, y);
    done();
}

// Platzhalter berechneter Felder (Formel, Masse) für die Anzeige
// Laufmittel: Standard-System und Kürzel bearbeiten ("default = CyH/EtOAc", "ep = pentane/Et2O")
function eluentLink(changed: () => void): HTMLElement {
    const a = h("a", LINK + "font-size:10.5px;align-self:flex-start;", "Shortcuts…");
    a.title = "Default system for bare ratios (10:1) and your own abbreviations (ep → pentane/Et2O)";
    a.onclick = async ev => {
        ev.preventDefault();
        const st = eluentSettings();
        const text = [`default = ${st.base}`, ...Object.entries(st.abbr).map(([k, v]) => `${k} = ${v}`)].join("\n");
        const r = await askText({ title: "Eluent shortcuts", multiline: true, allowEmpty: true, value: text, ok: "Save",
            placeholder: "default = CyH/EtOAc\nep = pentane/Et2O\nTM = toluene/MTBE",
            hint: "\"default\" is used when only a ratio is typed (10:1 → CyH/EtOAc 10:1). Other lines: abbreviation = eluent, used as the first word (ep 20:1 → pentane/Et2O 20:1)." });
        if (r === null) return;
        const next: EluentSettings = { base: "", abbr: {} };
        for (const line of r.split(/\r?\n/)) {
            const m = /^\s*([^=:]+?)\s*[=:]\s*(.+?)\s*$/.exec(line);
            if (!m) continue;
            if (m[1].toLowerCase() === "default") next.base = m[2]; else next.abbr[m[1]] = m[2];
        }
        setEluentSettings(next);
        changed();
    };
    return a;
}

// HRMS: gemessene Masse gegen die Ionen der Liste prüfen. Grün = innerhalb der Toleranz, rot = außerhalb.
// Ohne gewähltes Ion wird das passende eingetragen; passt ein anderes besser, gibt es einen Vorschlag. Alles änderbar.
function massInterpreter(m: MethodDef, e: DataEntry, inputs: Map<string, HTMLInputElement>, host: HTMLElement, changed: () => void): () => void {
    const hint = h("div", "font-size:11.5px;color:#555;margin-top:6px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;");
    host.appendChild(hint);
    const ions = m.fields.find(f => f.key === "ion")?.options?.filter(Boolean) ?? [];
    const found = inputs.get("found")!, ionIn = inputs.get("ion")!;
    const update = () => {
        hint.innerHTML = ""; found.style.background = ""; found.style.borderColor = "";
        const formula = currentInfo?.formula?.trim();
        const v = parseFloat(String(e.values.found ?? "").replace(",", "."));
        if (!formula || !Number.isFinite(v) || v <= 0) return;
        const tol = msTolerance();
        const all = matchIons(formula, v, ions);
        if (!all.length) return;
        let cur = all.find(x => x.ion === String(e.values.ion ?? "").trim());
        if (!cur && !String(e.values.ion ?? "").trim() && Math.abs(all[0].ppm) <= tol) {
            e.values.ion = all[0].ion; ionIn.value = all[0].ion; cur = all[0]; setTimeout(changed, 0);
        }
        const ok = (x: IonMatch) => Math.abs(x.ppm) <= tol;
        // Große Abweichungen in Da (−270809 ppm sagt wenig), kleine in ppm
        const fmtP = (x: IonMatch) => Math.abs(x.ppm) > 1000
            ? `${v - x.mz >= 0 ? "+" : "−"}${Math.abs(v - x.mz).toFixed(4)} Da`
            : `${x.ppm >= 0 ? "+" : "−"}${Math.abs(x.ppm).toFixed(1)} ppm`;
        if (cur) {
            found.style.background = ok(cur) ? "#eaf7ef" : "#fdeeee"; found.style.borderColor = ok(cur) ? "#62b37f" : "#d97a7a";
            hint.appendChild(h("span", `color:${ok(cur) ? "#2a7a4f" : "#b03a3a"};font-weight:600;`, `${cur.ion}: calcd ${cur.mz.toFixed(4)}, Δ ${fmtP(cur)}`));
        }
        const best = all[0];
        if (ok(best) && (!cur || (best.ion !== cur.ion && !ok(cur)))) {
            const use = h("a", LINK, `Use ${best.ion} (Δ ${fmtP(best)})`);
            use.title = `calcd ${best.mz.toFixed(4)} for ${best.formula}`;
            use.onclick = () => { e.values.ion = best.ion; ionIn.value = best.ion; changed(); };
            hint.appendChild(use);
        } else if (!ok(best) && !cur) {
            hint.appendChild(h("span", "color:#b03a3a;", `No ion within ±${tol} ppm (closest ${best.ion}, Δ ${fmtP(best)})`));
        }
        // Vertippt? Eine Ziffer anders oder zwei vertauscht – passt es dann zu einem Ion?
        if (!(cur ? ok(cur) : ok(best))) {
            const typo = typoFix(String(e.values.found ?? "").trim(), formula, ions, tol, cur?.ion);
            if (typo) {
                const a = h("a", LINK + "color:#b45309;", `Typo? ${typo.text} fits ${typo.ion} (Δ ${typo.ppm >= 0 ? "+" : "−"}${Math.abs(typo.ppm).toFixed(1)} ppm)`);
                a.title = "Click to use this value";
                a.onclick = () => { e.values.found = typo.text; found.value = typo.text; if (!String(e.values.ion ?? "").trim()) { e.values.ion = typo.ion; ionIn.value = typo.ion; } changed(); };
                hint.appendChild(a);
            }
        }
        const t = h("a", LINK + "color:#888;", `±${tol} ppm`);
        t.title = "Tolerance for the match – click to change";
        t.onclick = async () => {
            const r = await askText({ title: "Mass tolerance (ppm)", value: String(tol), ok: "Save" });
            const x = r ? parseFloat(r.replace(",", ".")) : NaN;
            if (x > 0) { setMsTolerance(x); update(); }
        };
        hint.appendChild(t);
    };
    return update;
}

// Eingabe mit einer geänderten Ziffer oder zwei vertauschten Nachbarziffern, die zu einem Ion passt (bestes zuerst)
function typoFix(text: string, formula: string, ions: string[], tol: number, ion?: string): { text: string; ion: string; ppm: number } | null {
    const cands = new Set<string>();
    for (let i = 0; i < text.length; i++) {
        if (!/\d/.test(text[i])) continue;
        for (let d = 0; d <= 9; d++) if (String(d) !== text[i]) cands.add(text.slice(0, i) + d + text.slice(i + 1));
        if (i + 1 < text.length && /\d/.test(text[i + 1]) && text[i] !== text[i + 1]) cands.add(text.slice(0, i) + text[i + 1] + text[i] + text.slice(i + 2));
    }
    let best: { text: string; ion: string; ppm: number } | null = null;
    for (const c of cands) {
        const x = parseFloat(c.replace(",", "."));
        if (!(x > 0)) continue;
        for (const mt of matchIons(formula, x, ion ? [ion] : ions))
            if (Math.abs(mt.ppm) <= tol && (!best || Math.abs(mt.ppm) < Math.abs(best.ppm))) best = { text: c, ion: mt.ion, ppm: mt.ppm };
    }
    return best;
}

function resolvedAuto(m: MethodDef, e: DataEntry) { return resolvedValues(m, e, { formula: currentInfo?.formula }); }

// Großansicht eines Bildes (auch für die Reaktionskontrolle in der Ansatztabelle)
export function showPicture(p: string, caption: string) { zoom(p, caption); }

// Großansicht; mit pick: Klick ins Spektrum übernimmt den nächsten Peak in die Tabelle
type Pick = { s: import("./spectra").Spectrum1D; add: (x: number) => void; method: MethodDef };
function zoom(p: string, caption: string, pick?: Pick) {
    document.getElementById("chem-ana-zoom")?.remove();
    const back = h("div", "position:fixed;inset:0;z-index:2700;background:rgba(0,0,0,0.6);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:zoom-out;");
    back.id = "chem-ana-zoom";
    const frame = h("div", "position:relative;");
    const img = h("img", "display:block;max-width:92vw;max-height:80vh;background:#fff;border-radius:6px;");
    img.src = fileUrl(p);
    frame.appendChild(img);
    const cap = h("div", "color:#fff;margin-top:8px;font-size:13px;", pick ? "Click a peak to add it to the table · Esc or click outside to finish" : caption);
    back.append(frame, cap);
    const done = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); done(); } };
    addEventListener("keydown", onKey, true);
    back.onclick = ev => { if (!pick || ev.target === back) done(); };
    if (pick) {
        img.style.cursor = "crosshair";
        const s = pick.s;
        // Achse wie in spectrumSvg (Breite 760, Ränder 20)
        let xa = Math.min(...s.x), xb = Math.max(...s.x);
        if (s.reverseX) [xa, xb] = [xb, xa];
        const W = 760, ml = 20, pw = W - 40;
        const dec = pick.method.id === "nmr-1h" ? 2 : pick.method.id === "ir" ? 0 : s.xLabel.includes("ppm") ? 1 : 1;
        img.onclick = ev => {
            ev.stopPropagation();
            const r = img.getBoundingClientRect();
            const sx = (ev.clientX - r.left) / r.width * W;
            const x0 = xa + (sx - ml) / pw * (xb - xa);
            // auf das nächste Maximum (Minimum bei IR in Transmission) im Umkreis von 4 px schnappen
            const win = Math.abs(xb - xa) / pw * 4 * (W / r.width);
            let best = -1;
            for (let i = 0; i < s.x.length; i++) {
                if (Math.abs(s.x[i] - x0) > win) continue;
                if (best < 0 || (s.invertPeaks ? s.y[i] < s.y[best] : s.y[i] > s.y[best])) best = i;
            }
            const x = best >= 0 ? s.x[best] : x0;
            pick.add(+x.toFixed(dec));
            const mk = h("div", `position:absolute;left:${ev.clientX - r.left - 1}px;top:0;bottom:0;width:2px;background:rgba(61,107,224,0.55);pointer-events:none;`);
            const lab = h("div", `position:absolute;left:${ev.clientX - r.left + 3}px;top:4px;font:11px sans-serif;color:#3d6be0;pointer-events:none;`, x.toFixed(dec));
            frame.append(mk, lab);
        };
    }
    document.body.appendChild(back);
}

// Signaltabelle: Zeilen mit + hinzufügen, Einfügen mehrerer Zeilen (Tab/Komma) aus Excel/MestReNova
function tableEditor(f: FieldDef, e: DataEntry, onChange: () => void): { el: HTMLElement; addValue: (x: number) => void } {
    const cols = f.columns ?? [];
    const wrap = h("div", "margin-top:8px;");
    wrap.appendChild(h("div", "font-size:11px;color:#666;margin-bottom:3px;", f.label));
    const tbl = h("table", "border-collapse:collapse;font-size:12px;");
    const rows = (): string[][] => { if (!Array.isArray(e.values[f.key])) e.values[f.key] = []; return e.values[f.key] as string[][]; };
    const draw = () => {
        tbl.innerHTML = "";
        const hr = h("tr");
        for (const c of cols) hr.appendChild(h("th", "text-align:left;font-weight:600;color:#555;padding:2px 4px;font-size:11px;", c.label));
        hr.appendChild(h("th"));
        tbl.appendChild(hr);
        rows().forEach((r, ri) => {
            const tr = h("tr");
            cols.forEach((c, ci) => {
                const td = h("td", "padding:1px 2px;");
                const inp = h("input", INP + `width:${c.width ?? 160}px;`);
                inp.value = r[ci] ?? "";
                if (c.options?.length) {
                    const id = `dl-col-${f.key}-${c.key}`;
                    if (!document.getElementById(id)) { const dl = h("datalist"); dl.id = id; for (const o of c.options) { const op = h("option"); op.value = o; dl.appendChild(op); } document.body.appendChild(dl); }
                    inp.setAttribute("list", id);
                }
                inp.oninput = () => { r[ci] = inp.value; onChange(); };
                inp.onpaste = ev => {
                    const t = ev.clipboardData?.getData("text") ?? "";
                    if (!/[\t\n]/.test(t)) return;
                    ev.preventDefault();
                    const lines = t.replace(/\r/g, "").split("\n").filter(l => l.trim());
                    lines.forEach((l, k) => {
                        const cells = l.split("\t");
                        const target = rows()[ri + k] ?? (rows().push(cols.map(() => "")), rows()[rows().length - 1]);
                        cells.forEach((v, j) => { if (ci + j < cols.length) target[ci + j] = v.trim(); });
                    });
                    onChange(); draw();
                };
                td.appendChild(inp); tr.appendChild(td);
            });
            const x = h("td", "padding:1px 4px;");
            const rm = h("a", "color:#b42318;cursor:pointer;", "×"); rm.title = "Remove the row";
            rm.onclick = () => { rows().splice(ri, 1); onChange(); draw(); };
            x.appendChild(rm); tr.appendChild(x);
            tbl.appendChild(tr);
        });
    };
    draw();
    const add = h("button", BTN + "margin-top:4px;", "+ Row");
    add.onclick = () => { rows().push(cols.map(() => "")); onChange(); draw(); (tbl.querySelector("tr:last-child input") as HTMLInputElement | null)?.focus(); };
    wrap.append(tbl, add);
    // Wert aus dem Spektrum: neue Zeile, absteigend einsortiert (wie δ und ν̃ üblich angegeben)
    const addValue = (x: number) => {
        const rs = rows();
        if (rs.some(r => (r[0] ?? "").trim() && Math.abs(parseFloat(r[0].replace(",", ".")) - x) < 1e-9)) return;
        const row = cols.map((_, i) => i === 0 ? String(x) : "");
        // eine leere Zeile wird ersetzt
        const blank = rs.findIndex(r => r.every(c => !c?.trim()));
        if (blank >= 0) rs.splice(blank, 1);
        let at = rs.findIndex(r => { const v = parseFloat((r[0] ?? "").replace(",", ".")); return !isNaN(v) && v < x; });
        if (at < 0) at = rs.length;
        rs.splice(at, 0, row);
        onChange(); draw();
    };
    return { el: wrap, addValue };
}

function pickMethod(question: string): Promise<MethodDef | null> {
    return new Promise(res => {
        const back = h("div", "position:fixed;inset:0;z-index:2750;background:rgba(20,24,32,0.2);display:flex;align-items:flex-start;justify-content:center;");
        const box = h("div", "margin-top:16vh;background:#fff;border-radius:12px;padding:14px 16px;box-shadow:0 12px 40px rgba(0,0,0,0.2);width:340px;font-size:13px;");
        box.appendChild(h("div", "font-weight:700;margin-bottom:8px;", question));
        const sel = h("select", INP + "width:100%;font-size:13px;padding:5px;");
        for (const m of allMethods()) { const o = h("option"); o.value = m.id; o.textContent = m.label; sel.appendChild(o); }
        const row = h("div", "display:flex;justify-content:flex-end;gap:8px;margin-top:12px;");
        const cancel = h("button", BTN, "Skip file"), ok = h("button", BTN_P, "OK");
        const done = (m: MethodDef | null) => { back.remove(); res(m); };
        cancel.onclick = () => done(null); ok.onclick = () => done(methodById(sel.value) ?? null);
        row.append(cancel, ok); box.append(sel, row); back.appendChild(box);
        document.body.appendChild(back);
    });
}

onMethodsChanged(() => {
    // offenes Fenster neu aufbauen, damit geänderte Methoden sofort gelten
    if (document.getElementById(ROOT_ID)) openAnalytics(view === "compound" ? currentInfo?.name : undefined);
});
