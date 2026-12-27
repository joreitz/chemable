// src/analytics/overview.ts
// Übersicht "welche Analytik ist da": eine Zeile pro Verbindung, eine Spalte pro Methode – ersetzt die
// übliche Excel-Liste. Zahlenwerte (Rf, mp, [α]) stehen direkt in der Zelle und lassen sich dort eintragen;
// andere Methoden zeigen ✓ (Daten da) oder ○ (gemessen, noch nicht eingetragen). Klick auf eine leere
// Zelle markiert "gemessen", Doppelklick öffnet den Eintrag.
import { clipboard } from "electron";
import { compoundKey, Compound } from "../io/project";
import { generateSVG } from "../export";
import { uiState } from "../core/ui-state";
import { CompoundData, DataEntry, MethodDef, newId } from "./model";
import { allMethods, methodById } from "./methods";
import { stereoFacts } from "../chemistry/stereo-centers";
import { listData, loadData, saveData, loadOverview, saveOverview, OverviewSettings, hasContent } from "./store";

export interface CompoundInfo { name: string; formula: string; mw: number | null; key?: string; compound?: Compound }

const DEFAULT_COLUMNS = ["nmr-1h", "nmr-13c", "hrms", "ir", "rf", "mp"];
const INP = "padding:3px 6px;border:1px solid #d5d5d5;border-radius:5px;font-size:12px;box-sizing:border-box;";
const BTN = "padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#222;cursor:pointer;font-size:12px;white-space:nowrap;";
function h<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag); if (style) el.style.cssText = style; if (text) el.textContent = text; return el;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Methoden mit einem einfachen Wert ("value") werden direkt in der Zelle bearbeitet
const valueField = (m: MethodDef) => m.fields.find(f => f.key === "value" && (f.type === "text" || f.type === "number"));

const thumbs = new Map<string, string>();
function thumb(c: CompoundInfo): string {
    const o = c.compound?.occurrences.find(q => q.atoms.length);
    if (!o) return "";
    const k = `${c.name}|${o.file}|${o.id}|${o.atoms.length}|${o.formula}`;
    if (!thumbs.has(k)) {
        const svg = generateSVG(o.atoms, o.bonds, new Set(o.atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
        thumbs.set(k, "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg));
    }
    return thumbs.get(k)!;
}

export function settings(): OverviewSettings {
    const s = loadOverview();
    if (s && Array.isArray(s.columns)) return { ...s, starred: Array.isArray(s.starred) ? s.starred : [] };
    // Standard: übliche Methoden und alles, was im Projekt schon vorkommt
    const used = new Set(listData().flatMap(d => d.entries.map(e => e.method)));
    const cols = [...DEFAULT_COLUMNS, ...allMethods().map(m => m.id).filter(id => used.has(id) && !DEFAULT_COLUMNS.includes(id))];
    return { columns: cols, starred: [] };
}

// Aus der Struktur: Stereozentren (für den Drehwert) und NMR-aktive Heterokerne (für "Other nucleus NMR")
const HETERO = new Set(["F", "P", "B", "Si", "N", "Se", "Sn", "Pt", "Li", "Al"]);
const factsCache = new Map<string, { possible: number; defined: number; hetero: boolean }>();
function factsOf(c: CompoundInfo): { possible: number; defined: number; hetero: boolean } | null {
    const o = c.compound?.occurrences.find(q => q.atoms.length);
    if (!o) return null;
    const k = `${o.file}|${o.id}|${o.atoms.length}|${o.bonds.length}|${o.bonds.filter(b => b.type === 5 || b.type === 6).length}`;
    if (!factsCache.has(k)) {
        const els = new Set(o.atoms.map(a => a.element));
        const fromFormula = (o.formula || c.formula || "").normalize("NFKD").match(/[A-Z][a-z]?/g) ?? [];
        factsCache.set(k, { ...stereoFacts(o.atoms, o.bonds), hetero: [...els, ...fromFormula].some(e => HETERO.has(e)) });
    }
    return factsCache.get(k)!;
}

export function drawOverview(el: HTMLElement, list: CompoundInfo[], open: (c: CompoundInfo, method?: string) => void) {
    const st = settings();
    let filter = "";
    const data = new Map<string, CompoundData>(listData().map(d => [compoundKey(d.compound), d] as [string, CompoundData]));
    const dataOf = (c: CompoundInfo) => data.get(compoundKey(c.name));
    const edit = (c: CompoundInfo, fn: (d: CompoundData) => void) => {
        const d = loadData(c.name, c.key);
        if (c.key) d.key = c.key;
        if (c.formula) d.formula = c.formula;
        fn(d);
        try { saveData(d); } catch (e) { alert((e as Error).message); return; }
        data.set(compoundKey(c.name), d);
    };
    const save = () => saveOverview(st);

    el.innerHTML = "";
    const bar = h("div", "display:flex;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap;");
    const search = h("input", INP + "width:200px;"); search.placeholder = "Filter compounds";
    search.oninput = () => { filter = search.value.trim().toLowerCase(); drawTable(); };
    const starLab = h("label", "display:flex;align-items:center;gap:4px;font-size:12px;color:#444;cursor:pointer;");
    const starCb = h("input"); starCb.type = "checkbox"; starCb.checked = !!st.onlyStarred;
    starCb.onchange = () => { st.onlyStarred = starCb.checked; save(); drawTable(); };
    starLab.append(starCb, document.createTextNode("★ only"));
    starLab.title = "Show only compounds marked with ★";
    const hint = h("span", "font-size:11.5px;color:#888;margin-right:auto;", "Click: mark as measured · Double-click: open");
    const colsBtn = h("button", BTN, "Columns…"); colsBtn.title = "Choose which methods are shown";
    colsBtn.onclick = () => columnsMenu(colsBtn);
    const copyBtn = h("button", BTN, "Copy table"); copyBtn.title = "Copy the overview for Excel or Word";
    copyBtn.onclick = () => { copyTable(); copyBtn.textContent = "Copied ✓"; setTimeout(() => copyBtn.textContent = "Copy table", 1500); };
    bar.append(search, starLab, hint, colsBtn, copyBtn);
    const wrap = h("div", "overflow:auto;background:#fff;border:1px solid #e1e4ea;border-radius:9px;");
    el.append(bar, wrap);

    const methods = () => st.columns.map(id => methodById(id)).filter((m): m is MethodDef => !!m);
    const visible = () => list.filter(c => (!st.onlyStarred || st.starred.includes(compoundKey(c.name)))
        && (!filter || c.name.toLowerCase().includes(filter) || c.formula.toLowerCase().includes(filter)));

    function drawTable() {
        wrap.innerHTML = "";
        const ms = methods(), rows = visible();
        if (!list.length) { wrap.appendChild(h("div", "color:#888;padding:16px;", "No named structures yet. Name structures in Structures – they show up here.")); return; }
        const tbl = h("table", "border-collapse:collapse;width:100%;font-size:12.5px;");
        const th = (t: string, s = "") => h("th", "position:sticky;top:0;background:#f3f5f8;border-bottom:1px solid #e1e4ea;padding:6px 8px;font-weight:600;color:#444;text-align:center;white-space:nowrap;z-index:1;" + s, t);
        const hr = h("tr");
        hr.append(th("", "width:22px;"), th("Compound", "text-align:left;"));
        for (const m of ms) {
            const n = list.filter(c => dataOf(c)?.entries.some(e => e.method === m.id)).length;
            const cell = th(m.label);
            cell.appendChild(h("div", "font-weight:400;font-size:10.5px;color:#999;", `${n}/${list.length}`));
            hr.appendChild(cell);
        }
        tbl.appendChild(hr);
        for (const c of rows) {
            const tr = h("tr", "border-bottom:1px solid #f0f1f4;");
            const key = compoundKey(c.name);
            const starred = st.starred.includes(key);
            const star = h("td", `text-align:center;cursor:pointer;color:${starred ? "#e0a100" : "#ccc"};font-size:14px;`, starred ? "★" : "☆");
            star.title = starred ? "Unmark" : "Mark as important";
            star.onclick = () => { st.starred = starred ? st.starred.filter(k => k !== key) : [...st.starred, key]; save(); drawTable(); };
            const nameTd = h("td", "padding:3px 8px;cursor:pointer;");
            const nm = h("div", "display:flex;align-items:center;gap:8px;");
            const src = thumb(c);
            if (src) { const img = h("img", "max-width:54px;max-height:34px;flex:none;"); img.src = src; nm.appendChild(img); }
            const tx = h("div", "min-width:0;");
            tx.append(h("div", "font-weight:600;", c.name), h("div", "font-size:11px;color:#888;", c.formula));
            nm.appendChild(tx);
            nameTd.appendChild(nm);
            nameTd.title = "Open the data of " + c.name;
            nameTd.onclick = () => open(c);
            tr.append(star, nameTd);
            for (const m of ms) tr.appendChild(cell(c, m));
            tbl.appendChild(tr);
        }
        if (!rows.length) {
            const tr = h("tr"); const td = h("td", "color:#888;padding:14px;", st.onlyStarred ? "No compound marked with ★." : "Nothing matches the filter.");
            td.colSpan = ms.length + 2; tr.appendChild(td); tbl.appendChild(tr);
        }
        wrap.appendChild(tbl);
    }

    function cell(c: CompoundInfo, m: MethodDef): HTMLElement {
        const td = h("td", "text-align:center;padding:2px 4px;min-width:64px;");
        const entries = dataOf(c)?.entries.filter(e => e.method === m.id) ?? [];
        const vf = valueField(m);
        const facts = factsOf(c);
        if (vf) {
            // Zahlenwert direkt bearbeiten
            const inp = h("input", "width:72px;border:1px solid transparent;border-radius:4px;padding:3px 4px;text-align:center;font-size:12.5px;background:transparent;");
            const e0 = entries[0];
            inp.value = e0 && typeof e0.values[vf.key] === "string" ? e0.values[vf.key] as string : "";
            inp.placeholder = e0 ? "○" : "";
            inp.title = `${m.label}${vf.unit ? ` (${vf.unit})` : ""} – type the value · Double-click: all fields`;
            // Drehwert: ohne mögliche Stereozentren "–", ohne festgelegte (Keile) eine graue 0
            if (m.id === "rotation" && facts && !e0) {
                if (!facts.possible) { inp.placeholder = "–"; inp.title = "No stereocentre in the structure – " + inp.title; }
                else if (!facts.defined) { inp.placeholder = "0"; inp.title = "No stereocentre drawn with wedges (racemic?) – " + inp.title; }
            }
            inp.onfocus = () => { inp.style.borderColor = "#3d6be0"; inp.style.background = "#fff"; };
            inp.onblur = () => { inp.style.borderColor = "transparent"; inp.style.background = "transparent"; commit(); };
            inp.onkeydown = ev => { ev.stopPropagation(); if (ev.key === "Enter") inp.blur(); if (ev.key === "Escape") { inp.value = last; inp.blur(); } };
            inp.ondblclick = () => open(c, m.id);
            let last = inp.value.trim();
            const commit = () => {
                const v = inp.value.trim();
                if (v === last) return;
                last = v;
                edit(c, d => {
                    let e = d.entries.find(q => q.method === m.id);
                    if (!e) { if (!v) return; e = { id: newId(), method: m.id, values: {}, files: [], created: Date.now() }; d.entries.push(e); }
                    e.values[vf.key] = v;
                    if (!v && !hasContent(e)) d.entries = d.entries.filter(q => q !== e);
                });
                // nicht neu zeichnen, solange in der Tabelle weitergetippt wird (Tab zur nächsten Zelle)
                setTimeout(() => { if (!wrap.contains(document.activeElement)) drawTable(); }, 0);
            };
            td.appendChild(inp);
            return td;
        }
        const done = entries.filter(hasContent).length;
        const mark = h("span", "display:inline-block;min-width:30px;padding:3px 0;border-radius:4px;cursor:pointer;user-select:none;");
        if (done) { mark.textContent = done > 1 ? `✓${done}` : "✓"; mark.style.color = "#2a7a4f"; mark.style.fontWeight = "700"; mark.title = "Data entered – click to open"; }
        else if (entries.length) { mark.textContent = "○"; mark.style.color = "#c27c0e"; mark.title = "Measured, no data entered yet – click to unmark, double-click to open"; }
        else if (m.id === "nmr-x" && facts && !facts.hetero) { mark.textContent = "–"; mark.style.color = "#c9ccd2"; mark.title = "No F, P, B, Si, N, Sn … in the structure – click to mark as measured anyway"; }
        else { mark.textContent = "·"; mark.style.color = "#d0d3d9"; mark.title = "Not measured – click to mark as measured"; }
        td.onmouseenter = () => td.style.background = "#f5f8ff"; td.onmouseleave = () => td.style.background = "";
        let clickTimer: ReturnType<typeof setTimeout> | undefined;
        td.onclick = () => {
            if (done) { open(c, m.id); return; }
            // kurz warten: ein Doppelklick soll nicht erst umschalten
            clearTimeout(clickTimer);
            clickTimer = setTimeout(() => {
                edit(c, d => {
                    const empty = d.entries.filter(q => q.method === m.id && !hasContent(q));
                    if (empty.length) d.entries = d.entries.filter(q => !empty.includes(q));
                    else d.entries.push({ id: newId(), method: m.id, values: {}, files: [], created: Date.now() });
                });
                drawTable();
            }, 230);
        };
        td.ondblclick = () => { clearTimeout(clickTimer); open(c, m.id); };
        td.appendChild(mark);
        return td;
    }

    function columnsMenu(anchor: HTMLElement) {
        document.getElementById("chem-ov-cols")?.remove();
        const r = anchor.getBoundingClientRect();
        const menu = h("div", `position:fixed;right:${Math.max(8, innerWidth - r.right)}px;top:${r.bottom + 4}px;z-index:2800;background:#fff;border:1px solid #ddd;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.18);padding:6px 10px;max-height:70vh;overflow:auto;font-size:12.5px;min-width:190px;`);
        menu.id = "chem-ov-cols";
        const groups = new Map<string, MethodDef[]>();
        for (const m of allMethods()) { const g = m.custom ? "Your methods" : m.group ?? "Other"; groups.set(g, [...(groups.get(g) ?? []), m]); }
        for (const [g, ms] of groups) {
            menu.appendChild(h("div", "font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#888;padding:6px 0 2px;", g));
            for (const m of ms) {
                const lab = h("label", "display:flex;align-items:center;gap:6px;padding:2px 0;cursor:pointer;");
                const cb = h("input"); cb.type = "checkbox"; cb.checked = st.columns.includes(m.id);
                cb.onchange = () => {
                    if (cb.checked) {
                        // in der Reihenfolge der Methodenliste einsortieren
                        const all = allMethods().map(q => q.id);
                        st.columns = [...st.columns, m.id].sort((a, b) => all.indexOf(a) - all.indexOf(b));
                    } else st.columns = st.columns.filter(id => id !== m.id);
                    save(); drawTable();
                };
                lab.append(cb, document.createTextNode(m.label));
                menu.appendChild(lab);
            }
        }
        document.body.appendChild(menu);
        const off = (ev: MouseEvent) => { if (!menu.contains(ev.target as Node) && ev.target !== anchor) { menu.remove(); removeEventListener("mousedown", off, true); } };
        setTimeout(() => addEventListener("mousedown", off, true), 0);
    }

    function copyTable() {
        const ms = methods(), rows = visible();
        const val = (c: CompoundInfo, m: MethodDef): string => {
            const es = dataOf(c)?.entries.filter(e => e.method === m.id) ?? [];
            const vf = valueField(m);
            if (vf) return es.map(e => String(e.values[vf.key] ?? "").trim()).filter(Boolean).join(" / ") || (es.length ? "measured" : "");
            return es.some(hasContent) ? "yes" : es.length ? "measured" : "";
        };
        const head = ["Compound", "Formula", ...ms.map(m => m.label)];
        const body = rows.map(c => [c.name, c.formula, ...ms.map(m => val(c, m))]);
        const tsv = [head, ...body].map(r => r.join("\t")).join("\n");
        const html = `<table border="1" cellspacing="0" cellpadding="3"><tr>${head.map(x => `<th>${esc(x)}</th>`).join("")}</tr>`
            + body.map(r => `<tr>${r.map(x => `<td>${esc(x)}</td>`).join("")}</tr>`).join("") + "</table>";
        clipboard.write({ text: tsv, html });
    }

    drawTable();
}

// Kurzfassung für die Substanzliste: welche Methoden haben Daten
export function summaryOf(d: CompoundData | undefined): { label: string; done: number; measured: number } {
    if (!d?.entries.length) return { label: "", done: 0, measured: 0 };
    const labels: string[] = [];
    let done = 0, measured = 0;
    for (const e of d.entries as DataEntry[]) {
        const m = methodById(e.method);
        const l = (m?.label ?? e.method).replace(/ NMR$/, "");
        if (hasContent(e)) done++; else measured++;
        if (!labels.includes(l)) labels.push(l);
    }
    return { label: labels.join(", "), done, measured };
}
