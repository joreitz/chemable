// src/analytics/analytics-panel.ts
// Fenster "Analytics": links die Verbindungen des Projekts, rechts die Messdaten der gewählten Verbindung.
// Jeder Eintrag: Felder der Methode, Signaltabelle, angehängte Dateien mit Vorschau und die fertige SI-Zeile.
// Dateien lassen sich hineinziehen; eingefügter SI-Text (MestReNova-Report) wird in Einträge zerlegt.
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer, clipboard, webUtils } from "electron";
import { project, projectCompounds, compoundKey, Compound } from "../io/project";
import { compoundEntries } from "../io/compound-list";
import { generateSVG } from "../export";
import { uiState } from "../core/ui-state";
import { askText } from "../ui/prompt";
import { CompoundData, DataEntry, MethodDef, FieldDef, newId, AttachedFile } from "./model";
import { allMethods, methodById, onMethodsChanged } from "./methods";
import { lineHtml, htmlToText, resolvedValues } from "./format";
import { parseSiText } from "./parse-text";
import { importPath } from "./importers";
import { listData, loadData, saveData, filePath, removeFile, analyticsRoot } from "./store";
import { openMethodEditor } from "./method-editor";
import { openLayoutEditor, openSiDocument } from "./si-document";

const ROOT_ID = "chem-analytics";
const css = <T extends HTMLElement>(el: T, s: string) => { el.style.cssText = s; return el; };
function h<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag); if (style) el.style.cssText = style; if (text) el.textContent = text; return el;
}
const BTN = "padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#222;cursor:pointer;font-size:12px;white-space:nowrap;";
const BTN_P = "padding:4px 11px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;font-size:12px;white-space:nowrap;";
const INP = "padding:3px 6px;border:1px solid #d5d5d5;border-radius:5px;font-size:12px;box-sizing:border-box;min-width:0;";
const fileUrl = (p: string) => "file://" + p.split(path.sep).map(encodeURIComponent).join("/") + "?t=" + Date.now();

interface CompoundInfo { name: string; formula: string; mw: number | null; key?: string; compound?: Compound }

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

export async function openAnalytics(name?: string) {
    if (!project.dir) { alert("Analytics are stored in the project folder. Open a folder first (File → Open Folder)."); return; }
    document.getElementById(ROOT_ID)?.remove();
    const back = h("div", "position:fixed;inset:0;z-index:2500;background:rgba(30,34,42,0.45);display:flex;align-items:stretch;justify-content:center;padding:28px;box-sizing:border-box;");
    back.id = ROOT_ID;
    const win = h("div", "flex:1;max-width:1320px;display:flex;flex-direction:column;background:#f6f7f9;border-radius:12px;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,0.3);font:13px 'Segoe UI',Arial,sans-serif;color:#222;");
    const top = h("div", "display:flex;align-items:center;gap:8px;padding:10px 14px;background:#fff;border-bottom:1px solid #e3e3e3;");
    const title = h("div", "font-size:15px;font-weight:700;margin-right:auto;", "Analytics");
    const close = () => { flush(); back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.getElementById("chem-prompt")) { e.stopPropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    const b = (label: string, tip: string, fn: () => void, primary = false) => { const x = h("button", primary ? BTN_P : BTN, label); x.title = tip; x.onclick = fn; return x; };
    top.append(title,
        b("Methods…", "Built-in methods and your own: fields, columns, pictures and the SI line", () => openMethodEditor()),
        b("SI layout…", "Arrange once where each part (name, structure, data lines, spectra …) goes in the SI", () => openLayoutEditor()),
        b("SI document…", "All compounds with data, laid out for the SI – print, PDF or copy to Word", () => { flush(); openSiDocument(); }, true),
        b("×", "Close (Esc)", close));
    const body = h("div", "flex:1;display:flex;min-height:0;");
    const side = h("div", "width:210px;flex:none;overflow:auto;background:#fff;border-right:1px solid #e3e3e3;padding:8px;");
    const main = h("div", "flex:1;overflow:auto;padding:14px 18px;min-width:0;");
    body.append(side, main);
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
    const counts = new Map(listData().map(d => [compoundKey(d.compound), d.entries.length] as [string, number]));

    const drawSide = () => {
        side.innerHTML = "";
        side.appendChild(h("div", "font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#666;margin:2px 4px 6px;", "Compounds"));
        if (!list.length) side.appendChild(h("div", "color:#888;font-size:12px;padding:4px;", "No named structures yet. Name structures in Structures, then add their data here."));
        for (const c of list) {
            const row = h("div", `display:flex;align-items:center;gap:6px;padding:5px 7px;border-radius:6px;cursor:pointer;${currentInfo && compoundKey(currentInfo.name) === compoundKey(c.name) ? "background:#e8eefc;" : ""}`);
            row.append(h("span", "font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", c.name),
                       h("span", "font-size:11px;color:#888;", String(counts.get(compoundKey(c.name)) ?? "")));
            row.onclick = () => { flush(); select(c); };
            side.appendChild(row);
        }
    };
    const select = (c: CompoundInfo) => {
        currentInfo = c;
        current = loadData(c.name, c.key);
        current.key = c.key ?? current.key;
        if (c.formula) current.formula = c.formula;
        const o = c.compound?.occurrences.find(q => q.smiles); if (o?.smiles) current.smiles = o.smiles;
        drawSide();
        drawMain(main, () => { counts.set(compoundKey(c.name), current?.entries.length ?? 0); drawSide(); });
    };
    const want = name ? list.find(c => compoundKey(c.name) === compoundKey(name)) : list[0];
    if (want) select(want); else { drawSide(); main.appendChild(h("div", "color:#777;", "Choose a compound on the left.")); }
}

// --- rechte Seite ---
function drawMain(main: HTMLElement, onCount: () => void) {
    const d = current!, info = currentInfo!;
    main.innerHTML = "";
    // Kopf: Bild, Name, Formel
    const head = h("div", "display:flex;gap:14px;align-items:center;margin-bottom:12px;");
    const occ = info.compound?.occurrences.find(q => q.atoms.length);
    if (occ) {
        const svg = generateSVG(occ.atoms, occ.bonds, new Set(occ.atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
        const img = h("img", "max-width:150px;max-height:100px;background:#fff;border:1px solid #e3e3e3;border-radius:8px;padding:4px;");
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        head.appendChild(img);
    }
    const t = h("div", "");
    t.append(h("div", "font-size:18px;font-weight:700;", info.name),
             h("div", "color:#555;margin-top:2px;", [info.formula, info.mw != null ? `${info.mw.toFixed(2)} g/mol` : ""].filter(Boolean).join(" · ")));
    head.appendChild(t);
    main.appendChild(head);

    // Werkzeuge
    const tools = h("div", "display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px;");
    const status = h("span", "color:#2a7a4f;font-size:12px;margin-left:6px;");
    const add = h("button", BTN_P, "+ Add data ▾");
    add.onclick = () => methodMenu(add, m => { d.entries.push({ id: newId(), method: m.id, values: {}, files: [], created: Date.now() }); changed(); });
    const imp = h("button", BTN, "Import files…");
    imp.title = "JCAMP-DX (.jdx), EPR (.DSC/.DTA), CSV/TXT spectra, PDF, PNG/JPG, MestReNova (.mnova, attached)";
    imp.onclick = async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false); if (ps) await importFiles(ps); };
    const impDir = h("button", BTN, "Import TopSpin folder…");
    impDir.title = "A Bruker experiment folder (e.g. …/10) with processed data: 1D and 2D spectra, parameters and peak list";
    impDir.onclick = async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", true); if (ps) await importFiles(ps); };
    const paste = h("button", BTN, "Paste SI text…");
    paste.title = "Paste lines like \"1H NMR (400 MHz, CDCl3) δ 7.26 (d, J = 8.0 Hz, 2H) …\" from MestReNova, TopSpin or an SI";
    paste.onclick = async () => {
        const txt = await askText({ title: "Paste SI text", multiline: true, value: clipboard.readText().slice(0, 20000),
            hint: "NMR (any nucleus, 2D), IR, HRMS, MS, UV/Vis, mp, Rf, [α], elemental analysis. Each part becomes an entry you can edit.", ok: "Add" });
        if (!txt) return;
        const found = parseSiText(txt);
        if (!found.length) { status.textContent = "Nothing recognized"; status.style.color = "#b45309"; return; }
        for (const f of found) d.entries.push({ id: newId(), method: f.method, values: f.values, files: [], created: Date.now() });
        changed(); status.style.color = "#2a7a4f"; status.textContent = `${found.length} entries added ✓`;
    };
    const copyAll = h("button", BTN, "Copy all lines");
    copyAll.title = "All SI lines of this compound in one paragraph";
    copyAll.onclick = () => {
        const lines = d.entries.filter(e => !e.hidden).map(e => { const m = methodById(e.method); return m ? lineHtml(m, e, { formula: info.formula }) : ""; }).filter(Boolean);
        const html = lines.join("; ") + ".";
        clipboard.write({ html, text: htmlToText(html) }); status.textContent = "Copied ✓";
    };
    tools.append(add, imp, impDir, paste, copyAll, status);
    main.appendChild(tools);

    const drop = h("div", "border:1.5px dashed #c9cfdb;border-radius:8px;padding:6px;text-align:center;color:#888;font-size:12px;margin-bottom:12px;",
        "Drop spectra, pictures, PDFs or a TopSpin folder here");
    main.appendChild(drop);
    const cards = h("div", "display:flex;flex-direction:column;gap:10px;");
    main.appendChild(cards);

    const changed = (redraw = true) => { scheduleSave(); if (redraw) { drawCards(); onCount(); } };

    async function importFiles(paths: string[], into?: DataEntry) {
        for (const p of paths) {
            status.style.color = "#555"; status.textContent = `Reading ${path.basename(p)}…`;
            try {
                const r = await importPath(d, p);
                let e = into;
                if (!e) {
                    let mid = r.method;
                    if (!mid) mid = (await pickMethod(`Which measurement is ${path.basename(p)}?`))?.id;
                    if (!mid) { removeFile(d, r.file.file); if (r.file.preview && r.file.preview !== r.file.file) removeFile(d, r.file.preview); continue; }
                    // in einen leeren Eintrag derselben Methode, sonst neu
                    e = d.entries.find(q => q.method === mid && !q.files.length);
                    if (!e) { e = { id: newId(), method: mid, values: {}, files: [], created: Date.now() }; d.entries.push(e); }
                }
                for (const [k, v] of Object.entries(r.values)) {
                    const cur = e.values[k];
                    const empty = cur == null || (typeof cur === "string" ? !cur.trim() : !cur.some(row => row.some(c => c?.trim())));
                    if (empty && v && (typeof v === "string" ? v.trim() : v.length)) e.values[k] = v;
                }
                e.files.push(r.file);
                status.style.color = "#2a7a4f"; status.textContent = r.message ?? `${path.basename(p)} added ✓`;
            } catch (err) { status.style.color = "#b45309"; status.textContent = (err as Error).message; }
        }
        changed();
    }
    const pathsOf = (ev: DragEvent) => [...(ev.dataTransfer?.files ?? [])].map(f => webUtils?.getPathForFile ? webUtils.getPathForFile(f) : (f as any).path).filter(Boolean) as string[];
    main.ondragover = ev => { ev.preventDefault(); drop.style.borderColor = "#3d6be0"; };
    main.ondragleave = () => { drop.style.borderColor = "#c9cfdb"; };
    main.ondrop = ev => { ev.preventDefault(); drop.style.borderColor = "#c9cfdb"; const ps = pathsOf(ev); if (ps.length) importFiles(ps); };

    function drawCards() {
        cards.innerHTML = "";
        if (!d.entries.length) cards.appendChild(h("div", "color:#888;padding:10px 2px;", "No data yet. Add a measurement, import a file or paste the SI text."));
        d.entries.forEach((e, idx) => cards.appendChild(card(e, idx)));
    }

    function card(e: DataEntry, idx: number): HTMLElement {
        const m = methodById(e.method) ?? { id: e.method, label: e.method + " (unknown method)", fields: [], line: "" };
        const box = h("div", `background:#fff;border:1px solid #e1e4ea;border-radius:9px;padding:10px 12px;${e.hidden ? "opacity:0.6;" : ""}`);
        const top = h("div", "display:flex;align-items:center;gap:8px;margin-bottom:8px;");
        top.appendChild(h("div", "font-weight:700;font-size:14px;margin-right:auto;", m.label));
        const up = h("button", BTN, "↑"); up.title = "Move up (order in the SI)"; up.disabled = idx === 0;
        up.onclick = () => { [d.entries[idx - 1], d.entries[idx]] = [d.entries[idx], d.entries[idx - 1]]; changed(); };
        const hide = h("label", "font-size:12px;color:#555;display:flex;align-items:center;gap:4px;cursor:pointer;");
        const hc = h("input"); hc.type = "checkbox"; hc.checked = !!e.hidden; hc.onchange = () => { e.hidden = hc.checked; changed(); };
        hide.append(hc, document.createTextNode("Not in SI"));
        const del = h("button", BTN, "Delete");
        del.onclick = () => {
            if (del.textContent === "Delete") { del.textContent = "Delete?"; del.style.color = "#b42318"; setTimeout(() => { del.textContent = "Delete"; del.style.color = ""; }, 2500); return; }
            for (const f of e.files) { removeFile(d, f.file); if (f.preview && f.preview !== f.file) removeFile(d, f.preview); }
            d.entries.splice(idx, 1); changed();
        };
        top.append(up, hide, del);
        box.appendChild(top);

        // Felder
        const grid = h("div", "display:flex;flex-wrap:wrap;gap:8px 14px;align-items:flex-end;");
        const auto = resolvedValues(m, e, { formula: currentInfo?.formula });
        const lineEl = h("div", "");
        const refreshLine = () => {
            const html = m.line ? lineHtml(m, e, { formula: currentInfo?.formula }) : "";
            lineEl.innerHTML = html || "<span style='color:#aaa'>Fill in the fields to get the SI line.</span>";
        };
        for (const f of m.fields) {
            if (f.type === "image") continue;
            if (f.type === "table") { box.appendChild(grid); box.appendChild(tableEditor(f, e, () => { refreshLine(); scheduleSave(); })); continue; }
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
            inp.oninput = () => { e.values[f.key] = inp.value; refreshLine(); scheduleSave(); };
            wrap.appendChild(inp);
            grid.appendChild(wrap);
        }
        if (grid.parentElement !== box) box.insertBefore(grid, box.children[1] ?? null);

        // Dateien
        const files = h("div", "display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start;margin-top:10px;");
        for (const f of e.files) files.appendChild(fileTile(f, () => {
            removeFile(d, f.file); if (f.preview && f.preview !== f.file) removeFile(d, f.preview);
            e.files = e.files.filter(q => q !== f); changed();
        }));
        const addF = h("button", BTN, "+ File");
        addF.title = "Attach a spectrum (JCAMP, PDF, picture, raw data) to this entry";
        addF.onclick = async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false); if (ps) await importFiles(ps, e); };
        files.appendChild(addF);
        box.appendChild(files);
        box.ondrop = ev => { ev.preventDefault(); ev.stopPropagation(); const ps = pathsOf(ev); if (ps.length) importFiles(ps, e); };
        box.ondragover = ev => { ev.preventDefault(); };

        // SI-Zeile
        const lineRow = h("div", "display:flex;gap:8px;align-items:flex-start;margin-top:10px;padding-top:8px;border-top:1px solid #eee;");
        css(lineEl, "flex:1;font-family:'Times New Roman',serif;font-size:13.5px;line-height:1.45;");
        const copy = h("button", BTN, "Copy");
        copy.onclick = () => { const html = lineHtml(m, e, { formula: currentInfo?.formula }); clipboard.write({ html: html + ".", text: htmlToText(html) + "." }); copy.textContent = "Copied ✓"; setTimeout(() => copy.textContent = "Copy", 1500); };
        lineRow.append(lineEl, copy);
        box.appendChild(lineRow);
        refreshLine();
        return box;
    }

    function fileTile(f: AttachedFile, onRemove: () => void): HTMLElement {
        const tile = h("div", "width:170px;border:1px solid #e3e3e3;border-radius:7px;background:#fafafa;overflow:hidden;font-size:11px;");
        const p = filePath(d, f);
        if (f.preview) {
            const img = h("img", "display:block;width:100%;max-height:110px;object-fit:contain;background:#fff;cursor:zoom-in;");
            img.src = fileUrl(filePath(d, f.preview));
            img.onclick = () => zoom(filePath(d, f.preview!), f.caption ?? f.file);
            tile.appendChild(img);
        }
        const row = h("div", "display:flex;align-items:center;gap:4px;padding:3px 5px;");
        const name = h("span", "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#333;", f.file);
        name.title = `${f.file}\nfrom ${f.original}`;
        const open = h("a", "color:#2a62d4;cursor:pointer;", "Open"); open.title = "Open with the default program"; open.onclick = () => ipcRenderer.invoke("open-path", p);
        const rm = h("a", "color:#b42318;cursor:pointer;margin-left:4px;", "×"); rm.title = "Remove the file";
        rm.onclick = onRemove;
        row.append(name, open, rm);
        tile.appendChild(row);
        return tile;
    }

    drawCards();
}

// Signaltabelle: Zeilen mit + hinzufügen, Einfügen mehrerer Zeilen (Tab/Komma) aus Excel/MestReNova
function tableEditor(f: FieldDef, e: DataEntry, onChange: () => void): HTMLElement {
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
    return wrap;
}

// Großansicht eines Vorschaubilds
function zoom(p: string, caption: string) {
    const back = h("div", "position:fixed;inset:0;z-index:2700;background:rgba(0,0,0,0.6);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:zoom-out;");
    const img = h("img", "max-width:92vw;max-height:84vh;background:#fff;border-radius:6px;");
    img.src = fileUrl(p);
    back.append(img, h("div", "color:#fff;margin-top:8px;font-size:13px;", caption));
    back.onclick = () => back.remove();
    document.body.appendChild(back);
}

// Methodenauswahl als Menü unter einem Knopf
function methodMenu(anchor: HTMLElement, pick: (m: MethodDef) => void) {
    document.getElementById("chem-method-menu")?.remove();
    const r = anchor.getBoundingClientRect();
    const menu = h("div", `position:fixed;left:${r.left}px;top:${r.bottom + 4}px;z-index:2800;background:#fff;border:1px solid #ddd;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.18);padding:6px;max-height:70vh;overflow:auto;min-width:200px;font-size:13px;`);
    menu.id = "chem-method-menu";
    const groups = new Map<string, MethodDef[]>();
    for (const m of allMethods()) { const g = m.custom ? "Your methods" : m.group ?? "Other"; groups.set(g, [...(groups.get(g) ?? []), m]); }
    for (const [g, ms] of groups) {
        menu.appendChild(h("div", "font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#888;padding:6px 8px 2px;", g));
        for (const m of ms) {
            const it = h("div", "padding:4px 10px;border-radius:5px;cursor:pointer;", m.label);
            it.onmouseenter = () => it.style.background = "#eef2fc"; it.onmouseleave = () => it.style.background = "";
            it.onclick = () => { menu.remove(); pick(m); };
            menu.appendChild(it);
        }
    }
    document.body.appendChild(menu);
    const off = (ev: MouseEvent) => { if (!menu.contains(ev.target as Node)) { menu.remove(); removeEventListener("mousedown", off, true); } };
    setTimeout(() => addEventListener("mousedown", off, true), 0);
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
    if (document.getElementById(ROOT_ID) && currentInfo) openAnalytics(currentInfo.name);
});
