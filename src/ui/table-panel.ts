// src/ui/table-panel.ts
// Ansatztabelle als Leiste am unteren Rand: Zeilen mit Rolle, Verbindung (verknüpft über den Namen),
// M aus der Zeichnung, Äquivalente, n, m, ρ, c, V, Ausbeute. Speichert automatisch.
import * as path from "path";
import { clipboard } from "electron";
import { ReactionTable, TableRow, ROLES, Role, readTable, writeTable, computeTable, newRow, fmt, RowResult } from "../io/tables";
import * as fs from "fs";
import { project, projectCompounds, compoundKey, resolveMolar, setTableOpener, onProjectChanged, rescan,
         openFolderDialog, newTable, freeTableName, duplicateTable, openPath } from "../io/project";
import { askText } from "./prompt";
import { onStructuresChanged, getLive, getRecords } from "../chemistry/structures";
import { REAGENTS } from "../chemistry/reagents";
import { goToCompound } from "./structure-menu";

const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };
const KEY = "chemable-table-panel";
const num = (s: string): number | undefined => {
    const v = parseFloat(s.replace(",", ".").trim());
    return Number.isFinite(v) ? v : undefined;
};

type NumField = "M" | "equiv" | "n" | "m" | "rho" | "c" | "V" | "mActual";
const COLS: { key: NumField | "ref" | "role" | "name" | "yield" | "note" | "del"; label: string; w: string; tip?: string }[] = [
    { key: "ref", label: "Ref", w: "34px", tip: "Reference compound (1 equiv). Enter its amount (n, m or V)." },
    { key: "role", label: "Role", w: "92px" },
    { key: "name", label: "Compound", w: "minmax(150px, 1.6fr)", tip: "Same name as a structure in the project = linked; M comes from the drawing." },
    { key: "M", label: "M (g/mol)", w: "86px", tip: "From the drawing or the built-in reagent list. Type to override." },
    { key: "equiv", label: "equiv", w: "62px" },
    { key: "n", label: "n (mmol)", w: "78px" },
    { key: "m", label: "m (mg)", w: "82px" },
    { key: "rho", label: "ρ (g/mL)", w: "66px", tip: "Density of a neat liquid → volume" },
    { key: "c", label: "c (M)", w: "58px", tip: "Concentration of a solution (mol/L) → volume" },
    { key: "V", label: "V (mL)", w: "70px" },
    { key: "yield", label: "Yield", w: "130px", tip: "Products: enter the isolated mass (mg)" },
    { key: "note", label: "Note", w: "minmax(90px, 1fr)" },
    { key: "del", label: "", w: "26px" },
];

// Neue Ansatztabelle zur offenen Zeichnung (Data-Menü, Strukturen-Panel)
export async function startNewTable() {
    if (!project.dir) {
        await openFolderDialog();          // Tabellen liegen im Projektordner
        if (!project.dir) return;
    }
    const base = project.file ? path.basename(project.file).replace(/\.chem$/i, "") : "Reaction";
    const name = await askText({ title: "New reaction table", value: freeTableName(base), ok: "Create",
        hint: `Saved in ${path.basename(project.dir)}${project.file ? `, linked to ${path.basename(project.file)}` : ""}.` });
    if (name) newTable(name);
}

export function initTablePanel() {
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
    function place() {
        const side = document.getElementById("project-sidebar");
        const left = side && side.style.display !== "none" ? side.getBoundingClientRect().right + 10 : 12;
        const tb = document.getElementById("toolbar")?.getBoundingClientRect();
        const right = tb && tb.left > innerWidth / 2 ? innerWidth - tb.left + 10 : 12;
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
            catch (e) { status.textContent = "⚠ Not saved"; alert("Saving the table failed: " + (e as Error).message); }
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
    }
    function close() {
        flush();
        file = null; table = null; root.style.display = "none";
    }
    setTableOpener(open);
    document.getElementById("btn-new-table")?.addEventListener("click", () => { startNewTable(); });

    // --- Rechnung und Anzeige der berechneten Werte (ohne Neuaufbau, Fokus bleibt erhalten) ---
    function recompute() {
        if (!table) return;
        const compounds = projectCompounds();
        results = computeTable(table, name => resolveMolar(name, compounds));
        for (const r of table.rows) {
            const res = results.get(r.id)!, c = cells.get(r.id);
            if (!c) continue;
            const setNum = (k: NumField, entered: number | undefined, computed: number | null | undefined, isEntered: boolean) => {
                const inp = c[k] as HTMLInputElement | undefined;
                if (!inp || document.activeElement === inp) return;
                // Eingetippte Werte bleiben wie eingegeben; berechnete werden gerundet, M immer mit 2 Nachkommastellen
                inp.value = isEntered ? String(entered ?? "") : k === "M" ? (computed != null ? computed.toFixed(2) : "") : fmt(computed);
                inp.style.color = isEntered ? "#111" : "#8a8a8a";
                inp.style.fontWeight = isEntered ? "600" : "400";
            };
            const isRef = table.reference === r.id;
            setNum("M", r.M, res.M, r.M != null);
            setNum("equiv", r.equiv, res.equiv, r.driver === "equiv" && !isRef);
            setNum("n", r.n, r.role === "product" ? res.nTheo : res.n, r.driver === "n" && r.role !== "product");
            setNum("m", r.m, res.m, r.driver === "m" && r.role !== "product");
            setNum("rho", r.rho, null, r.rho != null);
            setNum("c", r.c, null, r.c != null);
            setNum("V", r.V, res.V, r.driver === "V");
            if (isRef) { const e = c.equiv as HTMLInputElement; e.value = "1"; e.style.color = "#111"; }
            // Quelle der molaren Masse + Verknüpfung
            const badge = c.badge!;
            badge.textContent = res.source === "drawing" ? "↗ drawn" : res.source === "database" ? "list" : res.source === "manual" ? "manual" : r.name.trim() ? "?" : "";
            badge.style.color = res.source === "drawing" ? "#2a62d4" : res.source === "database" ? "#777" : res.source === "manual" ? "#555" : "#b45309";
            badge.style.cursor = res.source === "drawing" || (res.source === "manual" && res.formula) ? "pointer" : "default";
            badge.title = res.source === "drawing" ? `${res.formula ?? ""} – open the structure in its drawing`
                : res.source === "database" ? "M (and ρ) from the built-in reagent list"
                : res.source === "manual" ? "M entered by hand" : r.name.trim() ? "Not drawn in this project and not in the reagent list – draw & name it, or enter M." : "";
            const warn = c.warn!;
            warn.textContent = res.warnings.length ? "⚠" : "";
            warn.title = res.warnings.join("\n");
            if (c.yieldOut) c.yieldOut.textContent = res.yieldPct != null ? `→ ${fmt(res.yieldPct, 3)} %` : "";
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
            if (k === "equiv" || k === "n" || k === "m" || k === "V") {
                // Diese Größe bestimmt ab jetzt die Menge der Zeile
                r.equiv = r.n = r.m = r.V = undefined;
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
        const head = css(document.createElement("div"), "display:flex;align-items:center;gap:8px;padding:2px 12px 8px;flex:none;flex-wrap:wrap;");
        const icon = css(document.createElement("span"), "font-size:10px;font-weight:700;color:#fff;background:#2a9d6a;border-radius:3px;padding:1px 4px;");
        icon.textContent = "TABLE";
        const title = css(document.createElement("input"), "font-size:15px;font-weight:600;border:none;border-bottom:1px solid transparent;background:transparent;width:200px;padding:2px;") as HTMLInputElement;
        title.value = t.title; title.placeholder = "Title, e.g. JR-042";
        title.onfocus = () => title.style.borderBottomColor = "#ccc"; title.onblur = () => title.style.borderBottomColor = "transparent";
        title.oninput = () => { t.title = title.value; scheduleSave(); };
        const date = css(document.createElement("input"), "font-size:12px;border:1px solid #ddd;border-radius:4px;padding:2px 4px;") as HTMLInputElement;
        date.type = "date"; date.value = t.date; date.oninput = () => { t.date = date.value; scheduleSave(); };
        const fname = css(document.createElement("span"), "color:#888;font-size:11px;");
        fname.textContent = path.basename(file); fname.title = file;
        // Zugehörige Zeichnung (beim Anlegen verknüpft)
        const drawingLink = css(document.createElement("a"), "color:#2a62d4;font-size:11px;cursor:pointer;");
        if (t.drawing) {
            const dp = path.resolve(path.dirname(file), t.drawing);
            drawingLink.textContent = `↗ ${path.basename(dp)}`;
            drawingLink.title = fs.existsSync(dp) ? `Open the drawing ${dp}` : `Drawing not found: ${dp}`;
            drawingLink.onclick = () => { if (fs.existsSync(dp) && dp !== project.file) openPath(dp); };
        }
        const spacer = css(document.createElement("span"), "flex:1;");
        const button = (label: string, tip: string, fn: () => void, primary = false) => {
            const b = css(document.createElement("button"),
                `padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;border:1px solid ${primary ? "#3d6be0" : "#ccc"};` +
                `background:${primary ? "#3d6be0" : "#fff"};color:${primary ? "#fff" : "#222"};`);
            b.textContent = label; b.title = tip; b.onclick = fn; return b;
        };
        head.append(icon, title, date, fname, drawingLink, status, spacer,
            button("+ Row", "Add a compound", () => addRows([newRow(t.rows.length ? "reagent" : "reactant")]), true),
            button("+ From drawing", "Add all named structures of the open drawing that are not in the table yet", addFromDrawing),
            button("Copy", "Copy the table (paste into Excel, Word or an ELN)", copyTable),
            button("Duplicate", "Same table under a new name (e.g. for the next batch)", async () => {
                if (!file || !table) return;
                const src = file, snapshot = table;
                const name = await askText({ title: "Duplicate table", value: freeTableName(snapshot.title || "Copy", path.dirname(src)), ok: "Duplicate" });
                if (name) duplicateTable(src, snapshot, name);
            }),
            button("×", "Close the table", close));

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
            name.oninput = () => { r.name = name.value; recompute(); scheduleSave(); };
            const badge = css(document.createElement("span"), "font-size:10.5px;white-space:nowrap;");
            badge.onclick = () => { if (results.get(r.id)?.formula) goToCompound(r.name); };
            badge.dataset.row = r.id;
            const warn = css(document.createElement("span"), "color:#b45309;cursor:help;");
            nameWrap.append(name, badge, warn);
            c.badge = badge; c.warn = warn;
            // Zahlenfelder
            const M = field(r, "M"), equiv = field(r, "equiv", { disabled: isRef }),
                  n = field(r, "n", { disabled: isProduct }), m = field(r, "m", { disabled: isProduct }),
                  rho = field(r, "rho", { disabled: isProduct }), conc = field(r, "c", { disabled: isProduct }), V = field(r, "V", { disabled: isProduct });
            Object.assign(c, { M, equiv, n, m, rho, c: conc, V });
            // Ausbeute (nur Produkte)
            const yieldBox = css(document.createElement("div"), "display:flex;align-items:center;gap:4px;");
            if (isProduct) {
                const ma = field(r, "mActual", { ph: "mg isolated" }); ma.style.width = "70px";
                if (r.mActual != null) { ma.value = fmt(r.mActual, 4); ma.style.fontWeight = "600"; }
                const out = css(document.createElement("span"), "white-space:nowrap;color:#2a7a4f;font-weight:600;");
                c.yieldOut = out;
                yieldBox.append(ma, out);
            }
            // Notiz, Löschen
            const note = css(document.createElement("input"), "width:100%;box-sizing:border-box;padding:3px 5px;font-size:12px;border:1px solid #ddd;border-radius:4px;") as HTMLInputElement;
            note.value = r.note ?? ""; note.oninput = () => { r.note = note.value; scheduleSave(); };
            note.dataset.row = r.id; note.dataset.field = "note";
            const del = css(document.createElement("button"), "border:none;background:none;cursor:pointer;color:#999;font-size:14px;");
            del.textContent = "✕"; del.title = "Remove row";
            del.onclick = () => { t.rows = t.rows.filter(q => q !== r); if (t.reference === r.id) t.reference = null; build(); scheduleSave(); };
            grid.append(refBox, role, nameWrap, M, equiv, n, m, rho, conc, V, yieldBox, note, del);
        }
        scroller.appendChild(grid);

        if (!t.rows.length) {
            const hint = css(document.createElement("div"), "padding:14px 2px;color:#777;line-height:1.5;");
            hint.innerHTML = "Add compounds with <b>+ Row</b> or <b>+ From drawing</b>. Give each one the same name as its structure " +
                             "(Structures panel) – the molar mass then comes from the drawing. Mark the reference compound (Ref), " +
                             "enter its amount, and set equivalents for the rest.";
            scroller.appendChild(hint);
        } else if (!t.reference) {
            const hint = css(document.createElement("div"), "padding:6px 2px;color:#b45309;");
            hint.textContent = "Choose a reference compound (Ref) and enter its amount – all other amounts follow from the equivalents.";
            scroller.appendChild(hint);
        }

        const notes = css(document.createElement("textarea"),
            "margin:6px 12px 10px;height:46px;flex:none;resize:vertical;font-size:12px;padding:5px;border:1px solid #ddd;border-radius:6px;") as HTMLTextAreaElement;
        notes.placeholder = "Procedure, conditions, observations…";
        notes.value = t.notes; notes.oninput = () => { t.notes = notes.value; scheduleSave(); };

        root.append(grip, head, scroller, notes);
        recompute();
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

    function addFromDrawing() {
        if (!table) return;
        const have = new Set(table.rows.map(r => compoundKey(r.name)));
        const recs = getRecords();
        const named = getLive().map(s => recs.get(s.id)?.name.trim() ?? "").filter(n => n && !have.has(compoundKey(n)));
        const uniq = [...new Map(named.map(n => [compoundKey(n), n] as [string, string])).values()];
        if (!uniq.length) { alert("No new named structures in the open drawing. Name structures in the Structures panel first."); return; }
        addRows(uniq.map(n => newRow("reactant", n)));
    }

    function copyTable() {
        if (!table) return;
        const head = ["Role", "Compound", "Formula", "M (g/mol)", "equiv", "n (mmol)", "m (mg)", "ρ (g/mL)", "c (M)", "V (mL)", "Yield", "Note"];
        const rows = table.rows.map(r => {
            const x = results.get(r.id)!;
            return [ROLES.find(o => o.key === r.role)?.label ?? r.role, r.name + (table!.reference === r.id ? " (ref)" : ""), x.formula ?? "",
                    x.M != null ? x.M.toFixed(2) : "", fmt(x.equiv), fmt(r.role === "product" ? x.nTheo : x.n), fmt(x.m), fmt(r.rho), fmt(r.c), fmt(x.V),
                    x.yieldPct != null ? `${fmt(r.mActual, 4)} mg (${fmt(x.yieldPct, 3)} %)` : "", r.note ?? ""];
        });
        const tsv = [`${table.title}\t${table.date}`, head.join("\t"), ...rows.map(r => r.join("\t"))].join("\n");
        const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
        const html = `<table border="1" cellspacing="0" cellpadding="3"><caption>${esc(table.title)} – ${esc(table.date)}</caption>` +
            `<tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr>` +
            rows.map(r => `<tr>${r.map(v => `<td>${esc(v)}</td>`).join("")}</tr>`).join("") + `</table>`;
        clipboard.write({ text: tsv, html });
        status.textContent = "Copied ✓";
    }

    // Zeichnung/Projekt geändert (Namen, Strukturen) -> Werte neu berechnen
    let pending = false;
    const later = () => { if (!file || pending) return; pending = true; setTimeout(() => { pending = false; recompute(); }, 60); };
    onStructuresChanged(later);
    onProjectChanged(later);
}
