// src/ui/structure-menu.ts
// Panel "Structures": alle Moleküle der Zeichnung mit Vorschaubild, Name, Summenformel und molarer Masse.
// Klick aufs Bild wählt die Struktur aus und holt sie in die Mitte; gelöschte, benannte Strukturen
// bleiben unter "Not in drawing" und lassen sich wieder einfügen.
import { state } from "../state";
import { centerOn, viewCenter } from "../core/view";
import { uiState } from "../core/ui-state";
import { generateSVG } from "../export";
import { getRecords, getLive, isLive, onStructuresChanged, renameStructure, deleteRecord, selectStructure,
         insertRecord, showNames, setShowNames, StructureRecord } from "../chemistry/structures";
import { project, projectCompounds, compoundKey, onProjectChanged, openPath, Compound, Occurrence, tablesUsing, openTable } from "../io/project";
import { Atom, Bond } from "../types";
import * as path from "path";
import { copyCompoundList } from "../io/compound-list";
import { cachedData, onDataSaved } from "../analytics/store";
import { summaryOf } from "../analytics/overview";
import { openAnalytics } from "../analytics/analytics-panel";

const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };
const fileLabel = (f: string) => f ? path.basename(f).replace(/\.chem$/i, "") : "this drawing";

let renderRef: () => void = () => {};
// Struktur auswählen und in die Bildmitte holen
export function focusStructure(id: string) {
    const s = selectStructure(id);
    if (s) {
        centerOn((s.minX + s.maxX) / 2, (s.minY + s.maxY) / 2);
    }
    renderRef();
}
// Zu einem Vorkommen springen (öffnet ggf. die andere Datei)
async function goTo(o: Occurrence) {
    if (!o.file || o.file === project.file) { focusStructure(o.id); return; }
    if (await openPath(o.file)) focusStructure(o.id);
}
// Benannte Verbindung aus dem Projekt als Kopie in die offene Zeichnung setzen (Namenssuche)
export function insertCompoundCopy(c: Compound) {
    const o = c.occurrences.find(q => q.atoms.length) ?? c.occurrences[0];
    if (!o?.atoms.length) return;
    const { x: cx, y: cy } = viewCenter();
    const mx = o.atoms.reduce((s, a) => s + a.x, 0) / o.atoms.length, my = o.atoms.reduce((s, a) => s + a.y, 0) / o.atoms.length;
    state.saveState();
    const map = new Map<number, number>();
    for (const a of o.atoms) {
        const id = state.getNextId(); map.set(a.id, id);
        const copy: Atom = { ...a, id, x: a.x - mx + cx, y: a.y - my + cy };
        delete copy.mol;                       // bekommt in dieser Zeichnung eine eigene Struktur-ID
        state.addAtom(copy);
    }
    for (const b of o.bonds) if (map.has(b.id1) && map.has(b.id2)) state.addBond({ ...b, id1: map.get(b.id1)!, id2: map.get(b.id2)! });
    renderRef();
    // Gleicher Name = gleiche Verbindung
    const first = map.values().next().value;
    const live = getLive().find(s => s.atomIds.includes(first!));
    if (live) { renameStructure(live.id, c.name); selectStructure(live.id); }
    renderRef();
}

// Aus einer Tabelle: Verbindung zeigen – bevorzugt in der offenen Zeichnung
export function goToCompound(name: string) {
    const c = projectCompounds().find(q => q.key === compoundKey(name));
    if (!c) return;
    goTo(c.occurrences.find(o => !o.file || o.file === project.file) ?? c.occurrences[0]);
}
function svgThumb(atoms: Atom[], bonds: Bond[]): string {
    const svg = generateSVG(atoms, bonds, new Set(atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
    return svg ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : "";
}
// Zeile "Analytics: ¹H, ¹³C, HRMS" (bzw. "Add analytics") – öffnet die Daten der Verbindung
function analyticsLine(name: string, data: Map<string, import("../analytics/model").CompoundData>): HTMLElement | null {
    if (!project.dir || !name.trim()) return null;
    const s = summaryOf(data.get(compoundKey(name)));
    const line = document.createElement("div");
    if (!s.label) { line.appendChild(link("+ Analytics", `Enter analytical data for ${name}`, () => openAnalytics(name))); return line; }
    line.append(document.createTextNode("Analytics: "),
        link(s.label, `${s.done} with data${s.measured ? `, ${s.measured} measured only` : ""} – open`, () => openAnalytics(name)));
    return line;
}
function link(text: string, title: string, fn: () => void) {
    const a = css(document.createElement("a"), "color:#2a62d4;cursor:pointer;text-decoration:none;");
    a.textContent = text; a.title = title;
    a.onclick = e => { e.preventDefault(); fn(); };
    a.onmouseenter = () => a.style.textDecoration = "underline";
    a.onmouseleave = () => a.style.textDecoration = "none";
    return a;
}

export function initStructureMenu(render: () => void) {
    renderRef = render;
    const dialog = document.getElementById("structure-dialog");
    const panel = document.getElementById("structure-panel");
    if (!dialog || !panel) return;
    const isOpen = () => dialog.style.display === "block";

    document.getElementById("btn-structures")?.addEventListener("click", () => {
        dialog.style.display = isOpen() ? "none" : "block";
        if (isOpen()) refresh(true);
    });
    document.getElementById("structure-close")?.addEventListener("click", () => { dialog.style.display = "none"; });

    panel.innerHTML = "";
    const opts = css(document.createElement("label"), "display:flex;align-items:center;gap:6px;font-size:12px;margin:4px 0 8px;cursor:pointer;");
    const show = document.createElement("input"); show.type = "checkbox"; show.checked = showNames;
    show.onchange = () => { setShowNames(show.checked); render(); };
    opts.append(show, document.createTextNode("Show names on canvas"));
    const tableBtn = css(document.createElement("button"),
        "margin-left:auto;padding:3px 9px;font-size:11.5px;border:1px solid #3d6be0;border-radius:6px;background:#fff;color:#2a62d4;cursor:pointer;");
    tableBtn.textContent = "▦ New reaction table";
    tableBtn.title = "Batch table for this drawing – molar masses come from the named structures";
    tableBtn.onclick = e => { e.preventDefault(); document.getElementById("btn-new-table")?.click(); };
    opts.appendChild(tableBtn);
    const count = css(document.createElement("div"), "font-size:11px;color:#777;margin-bottom:6px;");
    const list = css(document.createElement("div"), "display:flex;flex-direction:column;gap:6px;");
    const orphHead = css(document.createElement("div"),
        "font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#666;margin:14px 0 4px;");
    orphHead.textContent = "Not in drawing";
    const orphHint = css(document.createElement("div"), "font-size:11px;color:#888;margin-bottom:6px;");
    orphHint.textContent = "Named structures you removed from the drawing. Insert puts them back with their name.";
    const orphList = css(document.createElement("div"), "display:flex;flex-direction:column;gap:6px;");
    const projHead = css(document.createElement("div"),
        "font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#666;margin:14px 0 4px;");
    projHead.style.cssText += "display:flex;align-items:center;";
    projHead.append(document.createTextNode("In this project"));
    const copyList = <HTMLButtonElement>css(document.createElement("button"),
        "margin-left:auto;padding:2px 8px;font-size:11px;font-weight:400;letter-spacing:0;text-transform:none;border:1px solid #ccc;border-radius:6px;background:#fff;color:#333;cursor:pointer;");
    copyList.textContent = "Copy list";
    copyList.title = "Copy all named compounds (name, structure, formula, M) as a table for Word or Excel";
    copyList.onclick = async () => {
        copyList.disabled = true;
        try { const n = await copyCompoundList(); copyList.textContent = `Copied ${n} ✓`; }
        catch (e) { alert("Copying the list failed: " + (e as Error).message); }
        finally { copyList.disabled = false; setTimeout(() => { copyList.textContent = "Copy list"; }, 1800); }
    };
    projHead.appendChild(copyList);
    const projHint = css(document.createElement("div"), "font-size:11px;color:#888;margin-bottom:6px;");
    const projList = css(document.createElement("div"), "display:flex;flex-direction:column;gap:5px;");
    const names = document.createElement("datalist"); names.id = "chem-compound-names";
    panel.append(opts, count, list, orphHead, orphHint, orphList, projHead, projHint, projList, names);
    const thumbCache = new Map<string, string>();

    // Zeilen werden wiederverwendet, damit Eingabefelder beim Aktualisieren den Fokus behalten
    const rows = new Map<string, { el: HTMLElement; img: HTMLImageElement; name: HTMLInputElement; info: HTMLElement;
                                   sig: string; actions: HTMLElement; orphan: boolean; links: HTMLElement }>();

    function thumb(r: StructureRecord): string {
        const live = getLive().find(s => s.id === r.id);
        const svg = live
            ? generateSVG(state.getAtoms(), state.getBonds(), new Set(live.atomIds), uiState.currentFontSize, { labels: false, graphics: false })
            : r.snapshot ? generateSVG(r.snapshot.atoms, r.snapshot.bonds, new Set(r.snapshot.atoms.map(a => a.id)), uiState.currentFontSize,
                                       { labels: false, graphics: false }) : "";
        return svg ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : "";
    }

    function makeRow(r: StructureRecord, orphan: boolean) {
        const el = css(document.createElement("div"),
            "display:grid;grid-template-columns:76px 1fr;gap:8px;align-items:center;padding:5px;border:1px solid #e3e3e3;border-radius:8px;background:#fff;");
        el.dataset.structure = r.id;
        const box = css(document.createElement("div"),
            "width:76px;height:56px;display:flex;align-items:center;justify-content:center;border-radius:5px;background:#fafafa;cursor:pointer;");
        const img = css(document.createElement("img"), "max-width:76px;max-height:56px;") as HTMLImageElement;
        box.appendChild(img);
        box.title = orphan ? "" : "Select on canvas";
        box.onclick = () => { if (!orphan) focusStructure(r.id); };
        const right = css(document.createElement("div"), "display:flex;flex-direction:column;gap:3px;min-width:0;");
        const name = css(document.createElement("input"), "width:100%;box-sizing:border-box;padding:3px 5px;font-size:12px;") as HTMLInputElement;
        name.type = "text"; name.placeholder = "Name or compound no., e.g. 3a";
        name.setAttribute("list", "chem-compound-names");   // Namen aus dem Projekt vorschlagen
        name.oninput = () => { renameStructure(r.id, name.value); render(); };
        name.onkeydown = e => { if (e.key === "Enter") name.blur(); e.stopPropagation(); };
        const info = css(document.createElement("div"), "font-size:11px;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;");
        const actions = css(document.createElement("div"), "display:flex;gap:4px;");
        if (orphan) {
            const btn = (t: string, fn: () => void) => {
                const b = css(document.createElement("button"),
                    "font-size:11px;padding:2px 8px;border:1px solid #ddd;border-radius:5px;background:#fff;cursor:pointer;");
                b.textContent = t; b.onclick = fn; actions.appendChild(b);
            };
            btn("Insert", () => {
                const c = viewCenter();
                const w = r.snapshot ? Math.max(...r.snapshot.atoms.map(a => a.x)) : 0, h = r.snapshot ? Math.max(...r.snapshot.atoms.map(a => a.y)) : 0;
                insertRecord(r.id, c.x - w / 2, c.y - h / 2);
                render();
            });
            btn("Forget", () => { deleteRecord(r.id); render(); });
        }
        const links = css(document.createElement("div"), "font-size:11px;color:#666;line-height:1.35;");
        right.append(name, info, links, actions);
        el.append(box, right);
        const row = { el, img, name, info, sig: "", actions, orphan, links };
        rows.set(r.id, row);
        return row;
    }

    function refresh(force = false) {
        if (!isOpen()) return;
        const recs = getRecords();
        const liveIds = getLive().map(s => s.id);
        const orphans = [...recs.values()].filter(r => !isLive(r.id)).sort((a, b) => +a.id.slice(1) - +b.id.slice(1));
        // Reihenfolge: wie die Strukturen entstanden sind (bei CDXML: wie im Schema)
        const ordered = liveIds.map(id => recs.get(id)!).filter(Boolean)
            .sort((a, b) => +a.id.slice(1) - +b.id.slice(1));

        for (const [id, row] of rows) if (!recs.has(id) || row.orphan === isLive(id)) { row.el.remove(); rows.delete(id); }
        const place = (r: StructureRecord, orphan: boolean, parent: HTMLElement, idx: number) => {
            const row = rows.get(r.id) ?? makeRow(r, orphan);
            // Nur umhängen, wenn die Position nicht stimmt – Umhängen nimmt dem Namensfeld den Fokus
            if (parent.children[idx] !== row.el) parent.insertBefore(row.el, parent.children[idx] ?? null);
            if (document.activeElement !== row.name) row.name.value = r.name;
            const mw = r.mw != null ? `${r.mw.toFixed(2)} g/mol` : "M n/a";
            row.info.textContent = `${r.formula || "–"} · ${mw}`;
            row.info.title = (r.smiles ? `SMILES: ${r.smiles}\n` : "") + (r.mw == null ? "Molar mass needs all atoms resolved (placeholders like R, Ar)." : "");
            const sig = (getLive().find(s => s.id === r.id)?.atomIds.length ?? -1) + r.formula + JSON.stringify(r.snapshot?.atoms.map(a => [a.x, a.y]) ?? []);
            if (force || row.sig !== sig) {
                row.sig = sig;
                const src = thumb(r);
                row.img.src = src;
                // Gleicher Maßstab für alle Vorschaubilder: kleine Moleküle (z. B. Li⁺) nicht aufblasen
                const m = /width="([\d.]+)" height="([\d.]+)"/.exec(decodeURIComponent(src));
                if (m) {
                    const k = Math.min(76 / +m[1], 56 / +m[2], 0.42);
                    row.img.style.width = `${+m[1] * k}px`; row.img.style.height = `${+m[2] * k}px`;
                }
            }
        };
        ordered.forEach((r, i) => place(r, false, list, i));
        orphans.forEach((r, i) => place(r, true, orphList, i));

        // --- Querverweise: gleicher Name = gleiche Verbindung im ganzen Projekt ---
        const compounds = projectCompounds();
        const byKey = new Map<string, Compound>(compounds.map(c => [c.key, c] as [string, Compound]));
        const nameKey = compounds.map(c => c.name).join("\n");
        if (names.dataset.key !== nameKey) {      // Vorschlagsliste nur bei Änderung neu bauen (sonst springt sie beim Tippen)
            names.dataset.key = nameKey; names.innerHTML = "";
            compounds.forEach(c => { const o = document.createElement("option"); o.value = c.name; names.appendChild(o); });
        }
        const anaData = new Map(cachedData().map(d => [compoundKey(d.compound), d] as [string, import("../analytics/model").CompoundData]));
        for (const r of ordered) {
            const row = rows.get(r.id)!;
            row.links.innerHTML = "";
            const ana = analyticsLine(r.name, anaData);
            if (ana) row.links.append(ana);
            const tabs = r.name.trim() ? tablesUsing(r.name) : [];
            if (tabs.length) {
                const line = document.createElement("div");
                line.append(document.createTextNode("Used in: "));
                tabs.forEach((tb, k) => {
                    if (k) line.append(document.createTextNode(" · "));
                    line.append(link("▦ " + tb.title, `Open table ${path.basename(tb.file)}`, () => openTable(tb.file)));
                });
                row.links.append(line);
            }
            const c = r.name.trim() ? byKey.get(compoundKey(r.name)) : undefined;
            if (!c) continue;
            const others = c.occurrences.filter(o => o.file && o.file !== project.file);
            if (others.length) {
                row.links.append(document.createTextNode("Also in: "));
                others.forEach((o, k) => {
                    if (k) row.links.append(document.createTextNode(" · "));
                    row.links.append(link(fileLabel(o.file), `Open ${path.basename(o.file)} at ${o.name}`, () => goTo(o)));
                });
            }
            if (c.formulas.length > 1) {
                const w = css(document.createElement("div"), "color:#b45309;");
                w.textContent = `⚠ Same name, different formula: ${c.formulas.join(" / ")}`;
                w.title = "Structures with the same name are treated as the same compound. Check the drawings or rename one.";
                row.links.append(w);
            }
        }

        // --- Projektübersicht: Verbindungen, die (auch) in anderen Dateien vorkommen ---
        projList.innerHTML = "";
        const elsewhere = compounds.filter(c => c.occurrences.some(o => o.file && o.file !== project.file));
        projHead.style.display = "flex"; projHint.style.display = "";
        projHint.textContent = !project.dir ? "Open a project folder (File → Open Folder…) to see and link structures from all drawings."
            : elsewhere.length ? "Named structures from the other drawings in this folder. Same name = same compound."
            : "No named structures in the other drawings of this folder yet.";
        for (const c of elsewhere) {
            const o0 = c.occurrences.find(o => o.file && o.file !== project.file)!;
            const row = css(document.createElement("div"),
                "display:grid;grid-template-columns:56px 1fr;gap:8px;align-items:center;padding:4px;border:1px solid #eee;border-radius:7px;background:#fff;");
            const box = css(document.createElement("div"),
                "width:56px;height:42px;display:flex;align-items:center;justify-content:center;background:#fafafa;border-radius:4px;cursor:pointer;");
            box.title = `Open ${path.basename(o0.file)}`; box.onclick = () => goTo(o0);
            const img = css(document.createElement("img"), "max-width:56px;max-height:42px;") as HTMLImageElement;
            const tk = `${o0.file}|${o0.id}|${o0.formula}|${o0.atoms.length}`;
            if (!thumbCache.has(tk)) thumbCache.set(tk, svgThumb(o0.atoms, o0.bonds));
            img.src = thumbCache.get(tk)!;
            box.appendChild(img);
            const txt = css(document.createElement("div"), "font-size:11px;min-width:0;line-height:1.4;");
            const nm = css(document.createElement("div"), "font-weight:600;font-size:12px;");
            nm.textContent = c.name + (c.formulas.length > 1 ? "  ⚠" : "");
            if (c.formulas.length > 1) nm.title = `Different formulas: ${c.formulas.join(" / ")}`;
            const fo = css(document.createElement("div"), "color:#555;");
            const mw = o0.mw != null ? ` · ${o0.mw.toFixed(2)} g/mol` : "";
            fo.textContent = (c.formulas[0] ?? "–") + mw;
            const where = css(document.createElement("div"), "color:#666;");
            c.occurrences.forEach((o, k) => {
                if (k) where.append(document.createTextNode(" · "));
                where.append(link(fileLabel(o.file === project.file ? "" : o.file), o.file || "Current drawing", () => goTo(o)));
            });
            txt.append(nm, fo, where);
            const ana = analyticsLine(c.name, anaData);
            if (ana) txt.appendChild(ana);
            const tabs = tablesUsing(c.name);
            if (tabs.length) {
                const tl = css(document.createElement("div"), "color:#666;");
                tabs.forEach((tb, k) => { if (k) tl.append(document.createTextNode(" · ")); tl.append(link("▦ " + tb.title, path.basename(tb.file), () => openTable(tb.file))); });
                txt.appendChild(tl);
            }
            row.append(box, txt);
            projList.appendChild(row);
        }
        const named = ordered.filter(r => r.name.trim()).length;
        count.textContent = ordered.length
            ? `${ordered.length} structure${ordered.length === 1 ? "" : "s"} in the drawing · ${named} named`
            : "No structures yet – draw or open one.";
        orphHead.style.display = orphHint.style.display = orphans.length ? "" : "none";
    }

    // Zeichnung geändert -> Liste nachziehen (gebündelt, nicht bei jedem Mausereignis)
    let pending = false;
    onProjectChanged(() => { if (isOpen()) { pending = false; refresh(); } });
    onDataSaved(() => { if (isOpen()) setTimeout(() => refresh(), 0); });
    onStructuresChanged(() => {
        if (!isOpen() || pending) return;
        pending = true;
        setTimeout(() => { pending = false; refresh(); }, 40);
    });
}
