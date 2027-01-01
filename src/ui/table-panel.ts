// src/ui/table-panel.ts
// Ansatztabelle als Leiste am unteren Rand: Zeilen mit Rolle, Verbindung (verknüpft über den Namen),
// M aus der Zeichnung, Äquivalente, n, m, ρ, c, V, Ausbeute. Speichert automatisch.
import * as path from "path";
import { clipboard, ipcRenderer } from "electron";
import { ReactionTable, TableRow, ROLES, Role, readTable, writeTable, computeTable, newRow, fmt, RowResult,
         tableCells, OUT_COLS, OutOptions, procedureText, procedureToTemplate } from "../io/tables";
import * as fs from "fs";
import { project, projectCompounds, compoundKey, resolveMolar, setTableOpener, setTableState, onProjectChanged, rescan,
         openFolderDialog, newTable, freeTableName, duplicateTable, openPath, projectTableFiles } from "../io/project";
import { lookupMolar, pubchemNameFor, knownNameFor } from "../io/compound-lookup";
import { detectReaction } from "../chemistry/reaction-detect";
import { sameCompoundName } from "../chemistry/compound-match";
import { openPrintView, tableHtml, schemeFor, schemeImage, pageHtml, formatDate } from "./print-view";
import { tableDocx, tableXlsx, tableLatex, TableDoc } from "../io/table-export";
import { openReactionGraph } from "./reaction-graph";
import { openTemplatePicker, drawTemplate, templateFromTable, saveTemplate, openTemplatesFolder } from "./reaction-templates";
import { state } from "../state";
import { generateSmiles } from "../smiles";
import { askText } from "./prompt";
import { onStructuresChanged, getRecords, renameStructure, onStructureRenamed } from "../chemistry/structures";
import { REAGENTS } from "../chemistry/reagents";
import { goToCompound } from "./structure-menu";
import { importPath } from "../analytics/importers";
import { emptyData } from "../analytics/model";
import { expandPhrases } from "../analytics/si-phrases";
import { filePath, removeFile, cachedData } from "../analytics/store";
import { showPicture } from "../analytics/analytics-panel";
import { webUtils } from "electron";

const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };
const KEY = "chemable-table-panel";
const num = (s: string): number | undefined => {
    const v = parseFloat(s.replace(",", ".").trim());
    return Number.isFinite(v) ? v : undefined;
};

type NumField = "M" | "equiv" | "n" | "m" | "rho" | "c" | "V" | "mActual" | "cRxn";
const COLS: { key: NumField | "ref" | "role" | "name" | "note" | "del"; label: string; w: string; tip?: string }[] = [
    { key: "ref", label: "Ref", w: "34px", tip: "Reference compound (1 equiv). Enter its amount (n, m or V)." },
    { key: "role", label: "Role", w: "92px" },
    { key: "name", label: "Compound", w: "minmax(150px, 1.6fr)", tip: "Same name as a structure in the project = linked; M comes from the drawing." },
    { key: "M", label: "M (g/mol)", w: "86px", tip: "From the drawing or the built-in reagent list. Type to override." },
    { key: "equiv", label: "equiv", w: "70px", tip: "Equivalents. Product: yield in % (enter the isolated mass under m). Solvent: reaction concentration in mol/L – sets the volume." },
    { key: "n", label: "n (mmol)", w: "78px" },
    { key: "m", label: "m (mg)", w: "82px", tip: "Mass. Product: enter the isolated mass – the yield appears under equiv." },
    { key: "rho", label: "ρ (g/mL)", w: "66px", tip: "Density of a neat liquid → volume" },
    { key: "c", label: "c (M)", w: "58px", tip: "Concentration of a solution (mol/L) → volume" },
    { key: "V", label: "V (mL)", w: "70px" },
    { key: "note", label: "Note", w: "minmax(90px, 1fr)" },
    { key: "del", label: "", w: "26px" },
];

// Einstellungen für Kopieren und Drucken (Spalten, leere weglassen, vertikal, Dezimalkomma)
const OUT_KEY = "chemable-table-copy";
type OutSettings = OutOptions & { vertical: boolean };
function outSettings(): OutSettings {
    const d: OutSettings = { cols: {}, skipEmpty: true, decimalComma: false, vertical: false };
    try { return { ...d, ...JSON.parse(localStorage.getItem(OUT_KEY) ?? "{}") }; } catch { return d; }
}
const saveOutSettings = (o: OutSettings) => { try { localStorage.setItem(OUT_KEY, JSON.stringify(o)); } catch { /* ignore */ } };

// Reaktionsvorlage anwenden: Pfeil + Text zeichnen, neue Tabelle anlegen und aus der Zeichnung füllen
let fillHook: (() => Promise<void>) | null = null;
let procedureHook: ((text: string, si?: string) => void) | null = null;
let renderHook: () => void = () => {};
export function applyReactionTemplate() {
    openTemplatePicker(async t => {
        const r = drawTemplate(t);
        if (!r) return;
        state.clearSelection(); state.selectAtoms(r.atomIds); state.selectGraphics([r.arrowId]);
        renderHook();
        if (await startNewTable()) {
            await fillHook?.();
            if (t.procedure || t.si) procedureHook?.(t.procedure ?? "", t.si);   // Durchführung mit Platzhaltern, dazu die SI-Fassung
        }
    });
}

// Neue Ansatztabelle zur offenen Zeichnung (Data-Menü, Strukturen-Panel). true = angelegt und geöffnet
export async function startNewTable(): Promise<boolean> {
    if (!project.dir) {
        await openFolderDialog();          // Tabellen liegen im Projektordner
        if (!project.dir) return false;
    }
    const base = project.file ? path.basename(project.file).replace(/\.chem$/i, "") : "Reaction";
    const name = await askText({ title: "New reaction table", value: freeTableName(base), ok: "Create",
        hint: `Saved in ${path.basename(project.dir)}${project.file ? `, linked to ${path.basename(project.file)}` : ""}.` });
    if (!name) return false;
    newTable(name);
    return true;
}

export function initTablePanel(render: () => void = () => {}) {
    renderHook = render;
    const root = css(document.createElement("div"),
        "display:none;position:fixed;z-index:85;flex-direction:column;font-size:12px;overflow:hidden;");
    root.className = "glass-panel"; root.id = "table-panel";
    document.body.appendChild(root);
    // Tastenkürzel der Zeichenfläche (d, m, e …) nicht auslösen, während hier getippt wird
    root.addEventListener("keydown", e => {
        if (!(e.ctrlKey || e.metaKey)) e.stopPropagation();
        const el = e.target as HTMLElement;
        if ((e.key !== "Tab" && e.key !== "Enter") || !el.dataset?.field || !table) return;
        if (e.key === "Enter" && el.getAttribute("list") && (el as HTMLInputElement).value === "") return;
        // Eingaben wie im Tabellenblatt: eine Spalte von oben nach unten (z. B. alle equiv nacheinander)
        const ids = table.rows.map(r => r.id);
        const step = e.shiftKey ? -1 : 1;
        for (let i = ids.indexOf(el.dataset.row!) + step; i >= 0 && i < ids.length; i += step) {
            const next = root.querySelector(`[data-row="${ids[i]}"][data-field="${el.dataset.field}"]`) as HTMLInputElement | null;
            if (next && !next.disabled) { e.preventDefault(); next.focus(); next.select?.(); return; }
        }
    });

    let file: string | null = null;
    let table: ReactionTable | null = null;
    let height = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}").height ?? 300; } catch { return 300; } })();
    let results = new Map<string, RowResult>();
    const cells = new Map<string, Partial<Record<string, HTMLElement>>>();
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const status = css(document.createElement("span"), "color:#888;font-size:11px;min-width:60px;");

    // --- Position: zwischen Explorer (links) und Werkzeugleiste (rechts) ---
    // Platz zwischen den angedockten Leisten (Werkzeugleiste, Seitenleiste)
    function place() {
        let left = 12, right = 12;
        for (const id of ["toolbar", "side-panel"]) {
            const e = document.getElementById(id);
            if (!e || e.style.display === "none" || !/dock-(left|right)/.test(e.className)) continue;
            const r = e.getBoundingClientRect();
            if (r.left < innerWidth / 2) left = Math.max(left, r.right + 10); else right = Math.max(right, innerWidth - r.left + 10);
        }
        root.style.left = left + "px"; root.style.right = right + "px";
        root.style.bottom = "12px"; root.style.height = Math.max(160, Math.min(innerHeight - 120, height)) + "px";
    }
    addEventListener("resize", () => { if (file) place(); });
    onProjectChanged(() => { if (file) place(); });

    function scheduleSave() {
        status.textContent = "Saving…";
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = undefined;
            if (!file || !table) return;
            try { writeTable(file, table); status.textContent = "Saved ✓"; rescan(); }
            catch (e) { status.textContent = "Not saved"; alert("Saving the table failed: " + (e as Error).message); }
        }, 450);
    }

    // Ausstehende Änderung sofort schreiben (vor Wechsel oder Schließen)
    function flush() {
        if (saveTimer && file && table) {
            clearTimeout(saveTimer); saveTimer = undefined;
            try { writeTable(file, table); status.textContent = "Saved ✓"; } catch { /* Meldung kam schon */ }
        }
    }
    function open(p: string) {
        flush();
        try { table = readTable(p); }
        catch (e) { alert("Could not open the table: " + (e as Error).message); return; }
        file = p; status.textContent = "";
        build();
        scheduleAutoLookup(100);
    }
    function close() {
        flush();
        file = null; table = null; root.style.display = "none";
    }
    setTableOpener(open);
    // Von außen geschrieben (SI-Durchführung aus der Analytik): neu lesen, sonst überschreibt das nächste
    // Tippen die Änderung mit dem alten Stand im Speicher
    const reload = (p: string) => { if (file && path.resolve(file) === path.resolve(p)) open(file); };
    setTableState({ file: () => file, close, reload });
    document.getElementById("btn-new-table")?.addEventListener("click", () => { startNewTable(); });
    document.getElementById("btn-reaction-graph")?.addEventListener("click", () => { flush(); openReactionGraph(); });
    document.getElementById("btn-apply-template")?.addEventListener("click", applyReactionTemplate);

    // --- Rechnung und Anzeige der berechneten Werte (ohne Neuaufbau, Fokus bleibt erhalten) ---
    let preview: HTMLElement | null = null;
    let siView = false;                      // Textfeld zeigt die SI-Durchführung statt der Labor-Durchführung
    // Das Aussehen der Verbindung steht in der Analytik, nicht in der Tabelle - fürs {appearance} im Satz
    function extras(t: ReactionTable): Record<string, string> {
        const prod = t.rows.find(r => r.role === "product" && r.name.trim());
        const d = prod ? cachedData().find(q => compoundKey(q.compound) === compoundKey(prod.name)) : undefined;
        return { appearance: d?.appearance ?? "" };
    }
    function updatePreview() {
        if (!preview || !table) return;
        const raw = siView ? (table.si ?? "") : table.notes;
        // SI: immer zeigen, was gedruckt wird (aus Stichpunkten werden Sätze); Labor: nur bei Platzhaltern
        const text = siView ? expandPhrases(raw) : raw;
        const has = !!raw.trim() && (siView ? text !== raw || /\{[^{}\n]+\}/.test(text) : /\{[^{}\n]+\}/.test(raw));
        preview.style.display = has ? "block" : "none";
        if (has) preview.textContent = procedureText(table, results, outSettings().decimalComma, { text, extra: extras(table) });
    }
    // Tabelle mit eingesetzter Durchführung für Druck, PDF und Export
    const withProcedure = (t: ReactionTable): ReactionTable =>
        ({ ...t, notes: procedureText(t, results, outSettings().decimalComma, { extra: extras(t) }) });

    function recompute() {
        if (!table) return;
        const compounds = projectCompounds();
        results = computeTable(table, name => resolveMolar(name, compounds));
        setTimeout(updatePreview, 0);
        for (const r of table.rows) {
            const res = results.get(r.id)!, c = cells.get(r.id);
            if (!c) continue;
            const setNum = (k: NumField, entered: number | undefined, computed: number | null | undefined, isEntered: boolean, suffix = "") => {
                const inp = c[k] as HTMLInputElement | undefined;
                if (!inp || document.activeElement === inp) return;
                // Eingetippte Werte bleiben wie eingegeben; berechnete werden gerundet, M immer mit 2 Nachkommastellen
                const v = isEntered ? String(entered ?? "") : k === "M" ? (computed != null ? computed.toFixed(2) : "") : fmt(computed);
                inp.value = v && suffix ? v + suffix : v;
                inp.style.color = isEntered ? "#111" : "#8a8a8a";
                inp.style.fontWeight = isEntered ? "600" : "400";
            };
            const isRef = table.reference === r.id;
            setNum("M", r.M, res.M, r.M != null);
            if (r.role === "product") {
                // Produkt: equiv-Spalte zeigt die Ausbeute, m ist die Auswaage
                const e = c.equiv as HTMLInputElement;
                e.value = res.yieldPct != null ? `${fmt(res.yieldPct, 3)} %` : ""; e.placeholder = "yield";
                e.style.color = "#2a7a4f"; e.style.fontWeight = "600";
                setNum("n", undefined, res.nIso ?? res.nTheo, false);
                setNum("mActual", r.mActual, null, true);
                const m = c.mActual as HTMLInputElement;
                m.placeholder = res.m != null ? `theo. ${fmt(res.m)}` : "isolated";
                m.title = res.m != null ? `Isolated mass (mg). Theoretical: ${fmt(res.m)} mg, ${fmt(res.nTheo)} mmol` : "Isolated mass (mg)";
            } else {
                if (r.role === "solvent") setNum("cRxn", r.cRxn, res.cRxn, r.driver === "cRxn", " M");
                else setNum("equiv", r.equiv, res.equiv, r.driver === "equiv" && !isRef);
                setNum("n", r.n, res.n, r.driver === "n");
                setNum("m", r.m, res.m, r.driver === "m");
            }
            setNum("rho", r.rho, null, r.rho != null);
            setNum("c", r.c, null, r.c != null);
            setNum("V", r.V, res.V, r.driver === "V");
            if (isRef) { const e = c.equiv as HTMLInputElement; e.value = "1"; e.style.color = "#111"; }
            // Quelle der molaren Masse + Verknüpfung
            const badge = c.badge!;
            const unknown = !res.source && !!r.name.trim();
            badge.textContent = res.interpreted ? "formula?" : res.source === "drawing" ? "↗ drawn" : res.source === "database" ? "list" : res.source === "lookup" ? (res.from ?? "found")
                : res.source === "manual" ? "manual" : unknown ? "? look up" : "";
            badge.style.color = res.source === "drawing" ? "#2a62d4" : res.source === "database" ? "#777" : res.source === "lookup" ? "#b45309" : res.source === "manual" ? "#555" : "#b45309";
            badge.style.cursor = res.source === "drawing" || unknown ? "pointer" : "default";
            if (res.interpreted) { badge.style.color = "#b45309"; badge.style.cursor = "pointer"; }
            badge.title = res.interpreted ? `M ${res.M?.toFixed(2)} from the label read as a formula (${res.formula ?? ""}). Click to look the name up (KnowItAll, then PubChem) – or enter M.`
                : res.source === "drawing" ? `${res.formula ?? ""} – open the structure in its drawing`
                : res.source === "database" ? "M (and ρ) from the built-in reagent list"
                : res.source === "lookup" ? `${res.formula ?? ""} – M looked up by name in ${res.from}`
                : res.source === "manual" ? "M entered by hand" : unknown ? "Not drawn in this project and not in the reagent list. Click to look it up (KnowItAll, then PubChem) – or draw & name it, or enter M." : "";
            const warn = c.warn!;
            warn.textContent = res.warnings.length ? "!" : "";
            warn.title = res.warnings.join("\n");
        }
    }

    function field(r: TableRow, k: NumField, opts: { disabled?: boolean; ph?: string } = {}) {
        const inp = css(document.createElement("input"),
            "width:100%;box-sizing:border-box;padding:3px 4px;font-size:12px;text-align:right;border:1px solid #ddd;border-radius:4px;") as HTMLInputElement;
        inp.type = "text"; inp.inputMode = "decimal";
        inp.dataset.row = r.id; inp.dataset.field = k;
        if (opts.disabled) { inp.disabled = true; inp.style.background = "#f6f6f6"; }
        if (opts.ph) inp.placeholder = opts.ph;
        inp.oninput = () => {
            const v = num(inp.value);
            if (k === "equiv" || k === "n" || k === "m" || k === "V" || k === "cRxn") {
                // Diese Größe bestimmt ab jetzt die Menge der Zeile
                r.equiv = r.n = r.m = r.V = r.cRxn = undefined;
                if (v != null) { r[k] = v; r.driver = k; } else if (r.driver === k) r.driver = r.role === "solvent" ? "V" : "equiv";
                inp.style.color = "#111"; inp.style.fontWeight = "600";
            } else r[k] = v;
            recompute(); scheduleSave();
        };
        inp.onblur = () => recompute();
        return inp;
    }

    function build() {
        if (!table || !file) return;
        root.innerHTML = ""; cells.clear();
        root.style.display = "flex";
        place();
        const t = table;

        // Griff zum Ändern der Höhe
        const grip = css(document.createElement("div"), "height:6px;cursor:ns-resize;flex:none;");
        grip.onmousedown = e => {
            const y0 = e.clientY, h0 = root.getBoundingClientRect().height;
            const mv = (ev: MouseEvent) => { height = h0 + (y0 - ev.clientY); place(); };
            const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up);
                               try { localStorage.setItem(KEY, JSON.stringify({ height })); } catch { /* ignore */ } };
            addEventListener("mousemove", mv); addEventListener("mouseup", up);
        };

        // Kopfzeile
        // Schmal (Seitenleiste offen): Knöpfe rutschen als Ganzes in die zweite Zeile, statt dass der Titel zerfällt
        const head = css(document.createElement("div"), "display:flex;align-items:center;gap:6px 8px;padding:2px 12px 8px;flex:none;flex-wrap:wrap;");
        const info = css(document.createElement("div"), "display:flex;align-items:center;gap:8px;flex:1 1 300px;min-width:0;");
        const tools = css(document.createElement("div"), "display:flex;align-items:center;gap:6px;flex:none;margin-left:auto;");
        const icon = css(document.createElement("span"), "font-size:10px;font-weight:700;color:#fff;background:#2a9d6a;border-radius:3px;padding:1px 4px;");
        icon.textContent = "TABLE";
        const title = css(document.createElement("input"), "font-size:15px;font-weight:600;border:none;border-bottom:1px solid transparent;background:transparent;width:200px;flex:0 1 200px;min-width:90px;padding:2px;") as HTMLInputElement;
        title.value = t.title; title.placeholder = "Title, e.g. JR-042";
        title.onfocus = () => title.style.borderBottomColor = "#ccc"; title.onblur = () => title.style.borderBottomColor = "transparent";
        title.oninput = () => { t.title = title.value; scheduleSave(); };
        const date = css(document.createElement("input"), "font-size:12px;border:1px solid #ddd;border-radius:4px;padding:2px 4px;") as HTMLInputElement;
        date.type = "date"; date.value = t.date; date.oninput = () => { t.date = date.value; scheduleSave(); };
        const fname = css(document.createElement("span"), "color:#888;font-size:11px;");
        fname.textContent = path.basename(file); fname.title = file;
        if (t.title.trim() === path.basename(file, ".chemtable")) fname.style.display = "none";     // steht schon im Titel
        // Zugehörige Zeichnung (beim Anlegen verknüpft)
        const drawingLink = css(document.createElement("a"), "color:#2a62d4;font-size:11px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;");
        if (t.drawing) {
            const dp = path.resolve(path.dirname(file), t.drawing);
            drawingLink.textContent = `↗ ${path.basename(dp)}`;
            drawingLink.title = fs.existsSync(dp) ? `Open the drawing ${dp}` : `Drawing not found: ${dp}`;
            drawingLink.onclick = () => { if (fs.existsSync(dp) && dp !== project.file) openPath(dp); };
        }
        const button = (label: string, tip: string, fn: () => void, primary = false) => {
            const b = css(document.createElement("button"),
                `padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;border:1px solid ${primary ? "#3d6be0" : "#ccc"};` +
                `background:${primary ? "#3d6be0" : "#fff"};color:${primary ? "#fff" : "#222"};`);
            b.textContent = label; b.title = tip; b.onclick = fn; return b;
        };
        info.append(icon, title, date, fname, drawingLink, status);
        tools.append(
            button("+ Row", "Add a compound", () => addRows([newRow(t.rows.length ? "reagent" : "reactant")]), true),
            button("Fill from drawing", "Add what is drawn around the reaction arrow: left = reactants, right = products, above/below = reagents, " +
                   "plus the reagents written at the arrow (e.g. \"n-BuLi (1.1 eq), THF, −78 °C\"). Select one step first to use only that.", () => { fillFromDrawing(); }),
            copyGroup(),
            button("Print…", "Ready to print: number, date, scheme, table and procedure – print, save as PDF or copy", () => {
                if (table && file) openPrintView(withProcedure(table), file, tableCells(table, results, outSettings()));
            }),
            exportMenu(),
            moreMenu(),
            button("×", "Close the table", close));
        head.append(info, tools);

        // Tabelle
        const gridCols = COLS.map(c => c.w).join(" ");
        const scroller = css(document.createElement("div"), "flex:1;overflow:auto;padding:0 12px;");
        const grid = css(document.createElement("div"), `display:grid;grid-template-columns:${gridCols};gap:4px 6px;align-items:center;min-width:1100px;`);
        COLS.forEach(c => {
            const h = css(document.createElement("div"), "font-size:11px;font-weight:700;color:#666;padding:2px 0 4px;position:sticky;top:0;background:rgba(255,255,255,0.92);");
            h.textContent = c.label; if (c.tip) h.title = c.tip;
            if (["M", "equiv", "n", "m", "rho", "c", "V"].includes(c.key)) h.style.textAlign = "right";
            grid.appendChild(h);
        });

        const names = document.createElement("datalist"); names.id = "table-compound-names";
        const seen = new Set<string>();
        for (const c of projectCompounds()) { seen.add(c.key); const o = document.createElement("option"); o.value = c.name; o.label = "drawn"; names.appendChild(o); }
        for (const r of REAGENTS) if (!seen.has(compoundKey(r.name))) { const o = document.createElement("option"); o.value = r.name; names.appendChild(o); }
        grid.appendChild(names);

        for (const r of t.rows) {
            const c: Partial<Record<string, HTMLElement>> = {};
            cells.set(r.id, c);
            const isRef = t.reference === r.id, isProduct = r.role === "product", isSolvent = r.role === "solvent";
            // Ref
            const ref = document.createElement("input"); ref.type = "radio"; ref.name = "table-ref"; ref.checked = isRef;
            ref.disabled = isProduct || isSolvent;
            ref.title = "Reference compound (1 equiv)";
            ref.onchange = () => {
                t.reference = r.id;
                if (r.driver === "equiv") r.driver = "n";     // Bezug braucht eine absolute Menge
                build(); scheduleSave();
            };
            const refBox = css(document.createElement("div"), "text-align:center;"); refBox.appendChild(ref);
            // Rolle
            const role = css(document.createElement("select"), "width:100%;font-size:12px;padding:2px;") as HTMLSelectElement;
            ROLES.forEach(o => { const op = document.createElement("option"); op.value = o.key; op.textContent = o.label; role.appendChild(op); });
            role.value = r.role;
            role.onchange = () => {
                r.role = role.value as Role;
                if (r.role !== "solvent" && r.driver === "cRxn") { r.driver = "equiv"; r.equiv = 1; r.cRxn = undefined; }
                if (r.role === "product" || r.role === "solvent") {
                    if (t.reference === r.id) t.reference = null;
                    if (r.role === "solvent" && r.driver === "equiv") { r.driver = "V"; r.equiv = undefined; }
                    if (r.role === "product") { r.driver = "equiv"; r.equiv = r.equiv ?? 1; r.n = r.m = r.V = undefined; }
                }
                build(); scheduleSave();
            };
            // Verbindung
            const nameWrap = css(document.createElement("div"), "display:flex;align-items:center;gap:4px;min-width:0;");
            const name = css(document.createElement("input"), "flex:1;min-width:0;padding:3px 5px;font-size:12px;border:1px solid #ddd;border-radius:4px;") as HTMLInputElement;
            name.value = r.name; name.setAttribute("list", "table-compound-names"); name.placeholder = "Name, e.g. 3a or THF";
            name.dataset.row = r.id; name.dataset.field = "name"; role.dataset.row = r.id; role.dataset.field = "role"; ref.dataset.row = r.id;
            // Von Hand umbenannt: nicht mehr an die erkannte Struktur bzw. den nachgeschlagenen Wert gebunden
            name.oninput = () => { r.name = name.value; delete r.lookup; delete r.mol; recompute(); scheduleSave(); scheduleAutoLookup(); };
            const badge = css(document.createElement("span"), "font-size:10.5px;white-space:nowrap;");
            badge.onclick = () => {
                const res = results.get(r.id);
                if (res?.interpreted) lookupRow(r);
                else if (res?.source === "drawing") goToCompound(r.name);
                else if (!res?.source && r.name.trim()) lookupRow(r);
            };
            badge.dataset.row = r.id;
            const warn = css(document.createElement("span"), "color:#b45309;cursor:help;font-weight:700;padding:0 2px;");
            nameWrap.append(name, badge, warn);
            c.badge = badge; c.warn = warn;
            // Zahlenfelder
            // Kompakt: beim Produkt steht unter equiv die Ausbeute und unter m die Auswaage,
            // beim Lösungsmittel unter equiv die Reaktionskonzentration
            const M = field(r, "M"),
                  equiv = isSolvent ? field(r, "cRxn", { ph: "c (M)" }) : field(r, "equiv", { disabled: isRef || isProduct }),
                  n = field(r, "n", { disabled: isProduct }), m = isProduct ? field(r, "mActual") : field(r, "m"),
                  rho = field(r, "rho", { disabled: isProduct }), conc = field(r, "c", { disabled: isProduct }), V = field(r, "V", { disabled: isProduct });
            equiv.dataset.field = "equiv"; m.dataset.field = "m";      // Tab bleibt in der Spalte
            if (isSolvent) equiv.title = "Reaction concentration (mol/L): reference amount / this volume. Enter it to set the volume.";
            if (isProduct) { equiv.title = "Yield – enter the isolated mass under m"; equiv.style.background = "#f3faf6"; }
            Object.assign(c, { M, equiv, n, m, rho, c: conc, V }, isSolvent ? { cRxn: equiv } : {}, isProduct ? { mActual: m } : {});
            // Notiz, Löschen
            const note = css(document.createElement("input"), "width:100%;box-sizing:border-box;padding:3px 5px;font-size:12px;border:1px solid #ddd;border-radius:4px;") as HTMLInputElement;
            note.value = r.note ?? ""; note.oninput = () => { r.note = note.value; scheduleSave(); };
            note.dataset.row = r.id; note.dataset.field = "note";
            const del = css(document.createElement("button"), "border:none;background:none;cursor:pointer;color:#999;font-size:14px;");
            del.textContent = "✕"; del.title = "Remove row";
            del.onclick = () => { t.rows = t.rows.filter(q => q !== r); if (t.reference === r.id) t.reference = null; build(); scheduleSave(); };
            grid.append(refBox, role, nameWrap, M, equiv, n, m, rho, conc, V, note, del);
        }
        scroller.appendChild(grid);

        if (!t.rows.length) {
            const hint = css(document.createElement("div"), "padding:14px 2px;color:#777;line-height:1.5;");
            hint.innerHTML = "<b>Fill from drawing</b> reads the reaction around the arrow, or add compounds with <b>+ Row</b>. " +
                             "A row is linked to the structure with the same name – the molar mass comes from the drawing. " +
                             "Mark the reference compound (Ref), enter its amount, and set equivalents for the rest.";
            scroller.appendChild(hint);
        } else if (!t.reference) {
            const hint = css(document.createElement("div"), "padding:6px 2px;color:#b45309;");
            hint.textContent = "Choose a reference compound (Ref) and enter its amount – all other amounts follow from the equivalents.";
            scroller.appendChild(hint);
        }

        // Zwei Durchführungen: die fürs Laborbuch und die fürs SI. Leer bleibt die SI-Fassung, solange niemand
        // eine schreibt – dann druckt das SI weiter die Labor-Fassung.
        const tabs = css(document.createElement("div"), "margin:6px 12px -2px;flex:none;display:flex;gap:10px;align-items:baseline;font-size:11px;");
        const notes = css(document.createElement("textarea"),
            "margin:4px 12px 10px;height:46px;flex:none;resize:vertical;font-size:12px;padding:5px;border:1px solid #ddd;border-radius:6px;") as HTMLTextAreaElement;
        const tab = (label: string, si: boolean, tip: string) => {
            const a = css(document.createElement("a"), "cursor:pointer;");
            a.textContent = label; a.title = tip;
            a.onclick = () => { siView = si; fill(); };
            tabs.appendChild(a);
            return a;
        };
        const tLab = tab("Procedure", false, "For your lab book: bullet points are fine. Printed on the reaction sheet.");
        const tSi = tab("SI procedure", true, "What the SI document prints for the product. Short steps become sentences: " +
            "\"MgSO4 / brine, column 10:1\". Empty: the SI uses the lab procedure.");
        const hint = css(document.createElement("span"), "color:#9aa3b0;margin-left:auto;");
        tabs.appendChild(hint);
        const fill = () => {
            for (const [a, on] of [[tLab, !siView], [tSi, siView]] as const)
                a.style.cssText = `cursor:pointer;${on ? "color:#2a62d4;font-weight:700;" : "color:#777;"}`;
            notes.value = (siView ? t.si ?? "" : t.notes);
            notes.placeholder = siView ? "MgSO4 / brine, column 10:1 – or write the sentences yourself"
                                       : "Procedure, conditions, observations…";
            hint.textContent = siView ? "steps → sentences" : "";
            updatePreview();
        };
        notes.oninput = () => { if (siView) t.si = notes.value; else t.notes = notes.value; scheduleSave(); updatePreview(); };
        notes.title = "Placeholders are filled in for print, export and copy: {SM} / {P} starting material / product, " +
                      "{SM.m} mg, {SM.n} mmol, {SM.V} mL, {NaBH4.equiv}, {P.yield} %";
        fill();
        // Vorschau der Durchführung mit eingesetzten Werten (nur wenn Platzhalter vorkommen)
        preview = css(document.createElement("div"),
            "margin:-6px 12px 10px;max-height:70px;overflow:auto;flex:none;font-size:11.5px;color:#555;white-space:pre-wrap;" +
            "background:#f6f7f9;border-radius:6px;padding:4px 6px;display:none;");
        preview.title = "Procedure as printed";

        root.append(grip, head, scroller, tabs, notes, preview, controlStrip(t));
        recompute();
    }

    // --- Reaktionskontrolle: Roh-NMR, DC-Foto o. Ä. zur Tabelle (eine Zeile, Dateien im Projekt) ---
    function controlStrip(t: ReactionTable): HTMLElement {
        const strip = css(document.createElement("div"),
            "margin:-4px 12px 8px;flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:#666;min-height:22px;");
        const holder = () => emptyData(t.controlDir ?? "_rxn_" + path.basename(file ?? "table").replace(/\.[^.]+$/, ""));
        const attach = async (paths: string[]) => {
            t.controlDir = holder().compound;
            const d = holder();
            for (const p of paths) {
                try {
                    const r = await importPath(d, p);
                    (t.control ??= []).push({ file: r.file.file, original: r.file.original, kind: r.file.kind, preview: r.file.preview });
                } catch (e) { alert("Could not attach the file: " + (e as Error).message); }
            }
            scheduleSave(); strip.replaceWith(controlStrip(t));
        };
        const lab = css(document.createElement("span"), "font-weight:600;color:#555;");
        lab.textContent = "Reaction control";
        lab.title = "Crude NMR, TLC photo or another spectrum to check the reaction – drop a file here";
        strip.appendChild(lab);
        const d = holder();
        for (const f of t.control ?? []) {
            const chip = css(document.createElement("span"), "display:inline-flex;align-items:center;gap:5px;border:1px solid #e1e4ea;border-radius:6px;padding:1px 6px 1px 2px;background:#fff;");
            if (f.preview) {
                const img = css(document.createElement("img"), "height:20px;max-width:46px;object-fit:contain;cursor:zoom-in;") as HTMLImageElement;
                img.src = "file://" + filePath(d, f.preview).split(path.sep).map(encodeURIComponent).join("/");
                img.title = "Enlarge";
                img.onclick = () => showPicture(filePath(d, f.preview!), `Reaction control · ${t.title}`);
                chip.appendChild(img);
            }
            const a = css(document.createElement("a"), "color:#2a62d4;cursor:pointer;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;");
            a.textContent = f.file; a.title = `Open with the default program\nfrom ${f.original}`;
            a.onclick = () => ipcRenderer.invoke("open-path", filePath(d, f.file));
            const x = css(document.createElement("a"), "color:#b42318;cursor:pointer;");
            x.textContent = "×"; x.title = "Remove";
            x.onclick = () => {
                removeFile(d, f.file); if (f.preview && f.preview !== f.file) removeFile(d, f.preview);
                t.control = (t.control ?? []).filter(q => q !== f); scheduleSave(); strip.replaceWith(controlStrip(t));
            };
            chip.append(a, x);
            strip.appendChild(chip);
        }
        const add = css(document.createElement("a"), "color:#2a62d4;cursor:pointer;");
        add.textContent = t.control?.length ? "+ Add" : "+ Add spectrum";
        add.title = "NMR (TopSpin folder via drop), JCAMP-DX, PDF, picture";
        add.onclick = async () => { const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false); if (ps?.length) await attach(ps); };
        strip.appendChild(add);
        strip.ondragover = e => { e.preventDefault(); strip.style.background = "#eef2fc"; };
        strip.ondragleave = () => { strip.style.background = ""; };
        strip.ondrop = e => {
            e.preventDefault(); e.stopPropagation(); strip.style.background = "";
            const ps = [...(e.dataTransfer?.files ?? [])].map(f => webUtils?.getPathForFile ? webUtils.getPathForFile(f) : (f as any).path).filter(Boolean) as string[];
            if (ps.length) attach(ps);
        };
        return strip;
    }

    function addRows(rows: TableRow[]) {
        if (!table) return;
        table.rows.push(...rows);
        // Erste Nicht-Lösungsmittel-Zeile wird automatisch Bezug
        if (!table.reference) {
            const first = table.rows.find(r => r.role !== "solvent" && r.role !== "product");
            if (first) { table.reference = first.id; if (first.driver === "equiv") first.driver = "n"; }
        }
        build(); scheduleSave();
    }

    // --- Autodetect: Reaktion um den Pfeil herum einlesen ---
    async function fillFromDrawing() {
        if (!table || !file) return;
        const t = table, tFile = file;
        const linked = t.drawing ? path.resolve(path.dirname(tFile), t.drawing) : null;
        // Die Tabelle gehört zu einer anderen Zeichnung: diese öffnen (die offene wird im Projekt automatisch gespeichert)
        if (linked && linked !== project.file) {
            if (fs.existsSync(linked)) { if (!(await openPath(linked))) return; }
            else if (project.file && !confirm(`This table belongs to ${path.basename(linked)}, which no longer exists. Fill it from ${path.basename(project.file)}?`)) return;
        }
        const det = detectReaction();
        if (det.ambiguous) {
            alert(`The drawing has ${det.arrows} reaction arrows. Select one step first: draw a lasso around its arrow ` +
                  `(and its structures), or click the arrow with the Select tool. Then fill again.`);
            return;
        }
        if (!det.structures.length && !det.items.length) {
            alert("Nothing found. Draw the structures and a reaction arrow first (or select one reaction step).");
            return;
        }
        status.textContent = "Detecting…";
        // Unbenannte Strukturen bekommen einen Namen (gleicher Name = gleiche Verbindung): den Namen bzw. die
        // Nummer derselben Struktur an anderer Stelle im Projekt, sonst aus der KnowItAll-Datenbank,
        // sonst die nächste freie Nummer im Projekt
        const recs = getRecords(), atoms = state.getAtoms(), bonds = state.getBonds();
        const used = new Set([...projectCompounds().map(c => c.key), ...[...recs.values()].map(r => compoundKey(r.name))]);
        const named: string[] = [];
        for (const { s, role } of det.structures) {
            const rec = recs.get(s.id);
            if (rec?.name.trim()) continue;
            // Nur eine Beschriftung (Pd(OAc)2, tBuI, NBS): die Beschriftung ist der Name
            const lone = s.atomIds.length === 1 ? atoms.find(a => a.id === s.atomIds[0]) : undefined;
            // Markup der Beschriftung (_(2) tief, ^(+) hoch) als Klartext: "Pd(OAc)_(2)" → "Pd(OAc)2"
            const label = lone?.customLabel?.replace(/<[^>]+>/g, "").replace(/[_^]\((.*?)\)/g, "$1").replace(/\u2060/g, "").replace(/~/g, "").trim();
            if (label) { renameStructure(s.id, label); used.add(compoundKey(label)); named.push(label); continue; }
            const ids = new Set(s.atomIds);
            const smi = generateSmiles(atoms.filter(a => ids.has(a.id)), bonds.filter(b => ids.has(b.id1) && ids.has(b.id2) && b.type !== 4));
            const same = await sameCompoundName(smi, rec?.formula ?? "", projectCompounds());
            if (same) { renameStructure(s.id, same); named.push(same); continue; }
            let name = await knownNameFor(smi);
            // Gezeichnete Reagenzien, Katalysatoren, Lösungsmittel: sonst der gebräuchliche Name von PubChem
            if (!name && role !== "reactant" && role !== "product") {
                status.textContent = "Looking up names…";
                name = await pubchemNameFor(smi);
            }
            if (!name || used.has(compoundKey(name))) { let i = 1; while (used.has(compoundKey(String(i)))) i++; name = String(i); }
            used.add(compoundKey(name));
            renameStructure(s.id, name);
            named.push(name);
        }

        const have = new Set(t.rows.map(r => compoundKey(r.name)));
        const rows: TableRow[] = [];
        for (const { s, role } of det.structures) {
            const name = getRecords().get(s.id)?.name.trim() ?? "";
            if (!name || have.has(compoundKey(name))) continue;
            have.add(compoundKey(name));
            const row = newRow(role, name); row.mol = s.id;
            rows.push(row);
        }
        for (const it of det.items) {
            if (have.has(compoundKey(it.name))) continue;
            have.add(compoundKey(it.name));
            const row = newRow(it.role, it.name);
            if (it.equiv != null) { row.equiv = it.equiv; row.driver = "equiv"; }
            if (it.c != null) row.c = it.c;
            if (it.cRxn != null) { row.cRxn = it.cRxn; row.driver = "cRxn"; row.V = undefined; }
            if (it.note) row.note = it.note;
            rows.push(row);
        }
        // Reihenfolge: Edukte, Reagenzien, Katalysatoren, Lösungsmittel, Produkte
        const order: Record<Role, number> = { reactant: 0, reagent: 1, catalyst: 2, solvent: 3, product: 4 };
        rows.sort((a, b) => order[a.role] - order[b.role]);
        // Temperatur, Zeit usw. in die Durchführung
        const cond = [...new Set(det.conditions)].join(", ");
        if (cond && !t.notes.includes(cond)) t.notes = (t.notes.trim() ? t.notes.trimEnd() + "\n" : "") + `Conditions: ${cond}`;
        if (!t.drawing && project.file) t.drawing = path.relative(path.dirname(tFile), project.file).split(path.sep).join("/");
        if (table === t) addRows(rows); else { t.rows.push(...rows); writeTable(tFile, t); }

        // Molmassen, die weder gezeichnet noch in der Liste sind: KnowItAll, dann PubChem
        const compounds = projectCompounds();
        let notFound: string[] = [];
        const lookedUp: string[] = [];
        for (const r of rows) {
            const mi = resolveMolar(r.name, compounds);
            if (r.role === "solvent" || (mi.M != null && !mi.interpreted)) continue;
            if (table === t) status.textContent = `Looking up ${r.name}…`;
            const l = await lookupMolar(r.name);
            if (l) { r.lookup = l; lookedUp.push(`${r.name} (${l.from})`); } else if (mi.M == null) notFound.push(r.name);
            tried.add(compoundKey(r.name));
        }
        if (table === t) { recompute(); scheduleSave(); } else writeTable(tFile, t);
        const msg = [rows.length ? `${rows.length} added` : "Nothing new",
                     named.length ? `named ${named.join(", ")}` : "",
                     lookedUp.length ? `M looked up, please check: ${lookedUp.join(", ")}` : "", notFound.length ? `M unknown: ${notFound.join(", ")}` : ""];
        if (table === t) status.textContent = msg.filter(Boolean).join(" · ");
    }

    // --- Export: Word, Excel, LaTeX, PDF (Spalten und Optionen wie beim Kopieren) ---
    async function exportTable(kind: "docx" | "xlsx" | "tex" | "copy-tex" | "pdf") {
        if (!table || !file) return;
        const t = table, src = file, o = outSettings(), c = tableCells(t, results, o);
        const base = (t.title || "Reaction").replace(/[\\/:*?"<>|]/g, "-");
        try {
            if (kind === "pdf") {
                const p = await ipcRenderer.invoke("print-html", pageHtml(withProcedure(t), c, schemeFor(t, src)), "pdf", base);
                if (p) status.textContent = `Saved ${path.basename(p)} ✓`;
                return;
            }
            const scheme = kind === "docx" ? schemeFor(t, src) : null;
            const doc: TableDoc = { title: t.title, date: formatDate(t.date), notes: procedureText(t, results, o.decimalComma), cells: c, vertical: o.vertical,
                                    scheme: scheme ? await schemeImage(scheme) : null };
            if (kind === "copy-tex") { clipboard.writeText(tableLatex(doc)); status.textContent = "LaTeX copied ✓"; return; }
            const fmt = { docx: { name: "Word document", title: "Export as Word" }, xlsx: { name: "Excel workbook", title: "Export as Excel" },
                          tex: { name: "LaTeX", title: "Export as LaTeX" } }[kind];
            const p: string | null = await ipcRenderer.invoke("dialog-save-as", { title: fmt.title, name: fmt.name, ext: kind,
                defaultPath: path.join(path.dirname(src), `${base}.${kind}`) });
            if (!p) return;
            fs.writeFileSync(p, kind === "docx" ? tableDocx(doc) : kind === "xlsx" ? tableXlsx(doc) : tableLatex(doc));
            status.textContent = `Saved ${path.basename(p)} ✓`;
        } catch (e) {
            alert("Export failed: " + (e as Error).message);
        }
    }

    function exportMenu(): HTMLElement {
        const b = css(document.createElement("button"), "padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;border:1px solid #ccc;background:#fff;color:#222;");
        b.textContent = "Export ▾"; b.title = "Save as Word, Excel, LaTeX or PDF (columns and options as for Copy)";
        b.onclick = () => {
            const old = document.getElementById("table-export-menu");
            if (old) { old.remove(); return; }
            const box = css(document.createElement("div"), "position:fixed;z-index:3000;background:#fff;border:1px solid #ccc;border-radius:8px;" +
                "box-shadow:0 6px 20px rgba(0,0,0,.2);padding:4px;font-size:12px;display:flex;flex-direction:column;min-width:170px;");
            box.id = "table-export-menu";
            const r = b.getBoundingClientRect();
            box.style.left = Math.max(8, Math.min(r.right - 170, innerWidth - 180)) + "px";
            box.style.bottom = (innerHeight - r.top + 6) + "px";
            const off = (e: MouseEvent) => {
                if (box.contains(e.target as Node) || e.target === b) return;
                box.remove(); removeEventListener("mousedown", off, true);
            };
            const item = (label: string, tip: string, kind: Parameters<typeof exportTable>[0]) => {
                const it = css(document.createElement("button"), "text-align:left;padding:6px 10px;border:none;background:none;cursor:pointer;border-radius:5px;font-size:12px;");
                it.textContent = label; it.title = tip;
                it.onmouseenter = () => it.style.background = "#eef3ff"; it.onmouseleave = () => it.style.background = "none";
                it.onclick = () => { box.remove(); removeEventListener("mousedown", off, true); exportTable(kind); };
                return it;
            };
            box.append(
                item("Word (.docx)…", "Title, date, scheme, table and procedure", "docx"),
                item("Excel (.xlsx)…", "Table and procedure; numbers stay numbers", "xlsx"),
                item("LaTeX (.tex)…", "Table as tabular, no extra packages needed", "tex"),
                item("Copy as LaTeX", "Same as LaTeX export, to the clipboard", "copy-tex"),
                item("PDF…", "The print page as PDF", "pdf"));
            document.body.appendChild(box);
            addEventListener("mousedown", off, true);
        };
        return b;
    }

    // "More ▾": Duplizieren, als Reaktionsvorlage speichern, Vorlagenordner
    function moreMenu(): HTMLElement {
        const b = css(document.createElement("button"), "padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;border:1px solid #ccc;background:#fff;color:#222;");
        b.textContent = "More ▾"; b.title = "Duplicate, save as reaction template";
        b.onclick = () => {
            const old = document.getElementById("table-more-menu");
            if (old) { old.remove(); return; }
            const box = css(document.createElement("div"), "position:fixed;z-index:3000;background:#fff;border:1px solid #ccc;border-radius:8px;" +
                "box-shadow:0 6px 20px rgba(0,0,0,.2);padding:4px;font-size:12px;display:flex;flex-direction:column;min-width:210px;");
            box.id = "table-more-menu";
            const r = b.getBoundingClientRect();
            box.style.left = Math.max(8, Math.min(r.right - 210, innerWidth - 220)) + "px";
            box.style.bottom = (innerHeight - r.top + 6) + "px";
            const item = (label: string, tip: string, fn: () => void) => {
                const it = css(document.createElement("button"), "text-align:left;padding:6px 10px;border:none;background:none;cursor:pointer;border-radius:5px;font-size:12px;");
                it.textContent = label; it.title = tip;
                it.onmouseenter = () => it.style.background = "#eef3ff"; it.onmouseleave = () => it.style.background = "none";
                it.onclick = () => { box.remove(); removeEventListener("mousedown", off, true); fn(); };
                return it;
            };
            box.append(
                item("Duplicate…", "Same table under a new name (e.g. for the next batch)", async () => {
                    if (!file || !table) return;
                    const src = file, snapshot = table;
                    const name = await askText({ title: "Duplicate table", value: freeTableName(snapshot.title || "Copy", path.dirname(src)), ok: "Duplicate" });
                    if (name) duplicateTable(src, snapshot, name);
                }),
                item("Save as reaction template…", "Reagents, catalysts, solvents and conditions – apply them later to other starting materials", async () => {
                    if (!table) return;
                    const t = table;
                    const name = await askText({ title: "Save as reaction template", placeholder: "e.g. Methylation (LDA, MeI)", ok: "Save",
                        hint: "Stores everything except reactants and products – the SI procedure comes along. " +
                              "Apply it with Data → Apply reaction template." });
                    if (!name) return;
                    // Durchführung: Namen und Mengen werden Platzhalter, prüfen und anpassen
                    let procedure = "";
                    const tok = procedureToTemplate(t, results);
                    if (tok.text) {
                        const v = await askText({ title: "Procedure for the template", multiline: true, allowEmpty: true, value: tok.text, ok: "Save",
                            hint: (tok.count === 0 ? "No names or amounts were found in the text to turn into placeholders. You can write them yourself: "
                                  : tok.count === 1 ? "1 name or amount became a placeholder. Placeholders: "
                                  : `${tok.count} names and amounts became placeholders: `) +
                                  `{SM} / {P} starting material / product, {SM.m} mg, {SM.n} mmol, {TBSCl.equiv} … ` +
                                  `They are filled in when the template is used. Leave empty to save without procedure.` });
                        if (v === null) return;
                        procedure = v;
                    }
                    try { if (saveTemplate(templateFromTable(t, name, procedure))) status.textContent = `Template "${name}" saved ✓`; }
                    catch (e) { alert("Saving the template failed: " + (e as Error).message); }
                }),
                item("Reaction templates folder", "Open the folder with your reaction templates", openTemplatesFolder));
            document.body.appendChild(box);
            const off = (e: MouseEvent) => {
                if (box.contains(e.target as Node) || e.target === b) return;
                box.remove(); removeEventListener("mousedown", off, true);
            };
            addEventListener("mousedown", off, true);
        };
        return b;
    }

    // Fallback: Molmassen, die weder gezeichnet noch in der Liste sind, automatisch nachschlagen
    // (KnowItAll, dann PubChem). Treffer bekommen eine Warnung am Eintrag; jeder Name nur einmal pro Sitzung.
    const tried = new Set<string>();
    let autoTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleAutoLookup(ms = 900) { clearTimeout(autoTimer); autoTimer = setTimeout(autoLookup, ms); }
    async function autoLookup() {
        const t = table;
        if (!t) return;
        const compounds = projectCompounds();
        const found: string[] = [], missing: string[] = [];
        for (const r of t.rows) {
            const key = compoundKey(r.name);
            if (!key || r.role === "solvent" || r.lookup || (r.M != null && Number.isFinite(r.M)) || tried.has(key)) continue;
            const mi = resolveMolar(r.name, compounds);
            if (mi.M != null && !mi.interpreted) continue;
            tried.add(key);
            status.textContent = `Looking up ${r.name}…`;
            const name = r.name, l = await lookupMolar(name);
            if (table !== t || r.name !== name) return;     // Tabelle gewechselt oder umbenannt
            if (l) { r.lookup = l; found.push(`${name} (${l.from})`); } else if (mi.M == null) missing.push(name);
        }
        if (!found.length && !missing.length) return;
        if (found.length) { recompute(); scheduleSave(); }
        const msg = [found.length ? `M looked up, please check: ${found.join(", ")}` : "",
                     missing.length ? `M unknown: ${missing.join(", ")}` : ""].filter(Boolean).join(" · ");
        status.textContent = msg;
        if (found.length) setTimeout(() => { if (table === t) status.textContent = msg; }, 600);   // nach "Saved"
    }

    async function lookupRow(r: TableRow) {
        status.textContent = `Looking up ${r.name}…`;
        const name = r.name, l = await lookupMolar(name);
        if (r.name !== name) return;                    // inzwischen umbenannt
        if (!l) { status.textContent = `${name}: not found – draw & name it, or enter M`; return; }
        r.lookup = l; recompute(); scheduleSave();
        status.textContent = `${name}: ${l.M.toFixed(2)} g/mol from ${l.from}, please check`;
    }

    // --- Kopieren (mit Einstellungen) ---
    function copyTable() {
        if (!table) return;
        const o = outSettings(), c = tableCells(table, results, o);
        // vertikal: eine Spalte pro Verbindung, Größen als Zeilen
        const grid = o.vertical ? c.head.map((h, i) => [h, ...c.rows.map(r => r[i])]) : [c.head, ...c.rows];
        const isHead = (ri: number, ci: number) => o.vertical ? ci === 0 : ri === 0;
        const isNum = (ri: number, ci: number) => o.vertical ? c.numeric[ri] && ci > 0 : c.numeric[ci];
        const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
        const tsv = [`${table.title}\t${table.date}`, ...grid.map(r => r.join("\t"))].join("\n");
        // Horizontal wie in der Druckansicht (Linien zwischen den Zeilen), vertikal als Gitter
        const html = !o.vertical ? `<p><b>${esc(table.title)}</b> – ${esc(table.date)}</p>` + tableHtml(c, true)
            : `<table border="1" cellspacing="0" cellpadding="3" style="border-collapse:collapse;font-size:9.5pt;"><caption>${esc(table.title)} – ${esc(table.date)}</caption>` +
            grid.map((r, ri) => `<tr>${r.map((v, ci) => {
                const tag = isHead(ri, ci) ? "th" : "td";
                return `<${tag} style="text-align:${isNum(ri, ci) ? "right" : "left"};">${esc(v)}</${tag}>`;
            }).join("")}</tr>`).join("") + `</table>`;
        clipboard.write({ text: tsv, html });
        status.textContent = "Copied ✓";
    }

    function copyGroup(): HTMLElement {
        const wrap = css(document.createElement("span"), "display:inline-flex;");
        const main = css(document.createElement("button"), "padding:4px 10px;border-radius:6px 0 0 6px;cursor:pointer;font-size:12px;border:1px solid #ccc;background:#fff;color:#222;");
        main.textContent = "Copy"; main.title = "Copy the table (paste into Excel, Word or an ELN)"; main.onclick = copyTable;
        const more = css(document.createElement("button"), "padding:4px 6px;border-radius:0 6px 6px 0;cursor:pointer;font-size:11px;border:1px solid #ccc;border-left:none;background:#fff;color:#444;");
        more.textContent = "▾"; more.title = "Settings for copy, print and export: columns, empty columns, orientation, decimal comma";
        more.onclick = () => copyMenu(more);
        wrap.append(main, more);
        return wrap;
    }

    function copyMenu(anchor: HTMLElement) {
        const old = document.getElementById("table-copy-menu");
        if (old) { old.remove(); return; }
        const o = outSettings();
        const box = css(document.createElement("div"), "position:fixed;z-index:3000;background:#fff;border:1px solid #ccc;border-radius:8px;" +
            "box-shadow:0 6px 20px rgba(0,0,0,.2);padding:10px 12px;font-size:12px;display:flex;flex-direction:column;gap:3px;min-width:200px;");
        box.id = "table-copy-menu";
        const r = anchor.getBoundingClientRect();
        box.style.left = Math.max(8, Math.min(r.right - 200, innerWidth - 220)) + "px";
        box.style.bottom = (innerHeight - r.top + 6) + "px";
        const headline = (t: string) => { const h = css(document.createElement("div"), "font-weight:700;color:#555;margin:2px 0 2px;"); h.textContent = t; return h; };
        const check = (label: string, val: boolean, set: (v: boolean) => void) => {
            const l = css(document.createElement("label"), "display:flex;gap:6px;align-items:center;cursor:pointer;");
            const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = val;
            cb.onchange = () => { set(cb.checked); saveOutSettings(o); };
            l.append(cb, label); return l;
        };
        box.append(headline("Columns (copy, print, export)"));
        const cols = css(document.createElement("div"), "display:grid;grid-template-columns:1fr 1fr;gap:3px 10px;");
        for (const col of OUT_COLS) cols.append(check(col.label, o.cols[col.key] !== false, v => { o.cols[col.key] = v; }));
        box.append(cols, headline("Options"),
            check("Leave out empty columns", o.skipEmpty, v => { o.skipEmpty = v; }),
            check("Compounds as columns (vertical)", o.vertical, v => { o.vertical = v; }),
            check("Decimal comma (1,5)", o.decimalComma, v => { o.decimalComma = v; }));
        document.body.appendChild(box);
        const off = (e: MouseEvent) => {
            if (box.contains(e.target as Node) || e.target === anchor) return;
            box.remove(); removeEventListener("mousedown", off, true);
        };
        addEventListener("mousedown", off, true);
    }

    // Zeichnung/Projekt geändert (Namen, Strukturen) -> Werte neu berechnen
    let pending = false;
    const later = () => { if (!file || pending) return; pending = true; setTimeout(() => { pending = false; recompute(); }, 60); };
    onStructuresChanged(later);
    onProjectChanged(later);

    fillHook = fillFromDrawing;
    procedureHook = (text, si) => {
        if (!table) return;
        if (text) table.notes = (table.notes.trim() ? table.notes.trimEnd() + "\n\n" : "") + text;
        if (si && !table.si?.trim()) table.si = si;
        build(); scheduleSave();
    };

    // Umbenennen einer erkannten Struktur in der Zeichnung benennt ihre Tabellenzeilen mit um
    const linkedToOpenDrawing = (t: ReactionTable, p: string) => !t.drawing || path.resolve(path.dirname(p), t.drawing) === project.file;
    const renames = new Map<string, string>();
    let renameTimer: ReturnType<typeof setTimeout> | undefined;
    onStructureRenamed((id, name) => {
        if (table && file && linkedToOpenDrawing(table, file)) {
            let changed = false;
            for (const r of table.rows) if (r.mol === id && r.name !== name) {
                r.name = name; changed = true;
                const inp = root.querySelector(`[data-row="${r.id}"][data-field="name"]`) as HTMLInputElement | null;
                if (inp) inp.value = name;
            }
            if (changed) { later(); scheduleSave(); }
        }
        if (!project.file) return;
        renames.set(id, name);
        clearTimeout(renameTimer);
        renameTimer = setTimeout(() => {
            let wrote = false;
            for (const p of projectTableFiles()) {
                if (p === file) continue;
                try {
                    const t = readTable(p);
                    if (!t.drawing || !linkedToOpenDrawing(t, p)) continue;
                    let changed = false;
                    for (const r of t.rows) { const n = r.mol ? renames.get(r.mol) : undefined; if (n && r.name !== n) { r.name = n; changed = true; } }
                    if (changed) { writeTable(p, t); wrote = true; }
                } catch { /* keine gültige Tabelle */ }
            }
            renames.clear();
            if (wrote) rescan();
        }, 800);
    });
}
