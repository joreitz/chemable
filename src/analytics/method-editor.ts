// src/analytics/method-editor.ts
// Messmethoden ansehen und eigene anlegen: Felder (Text, Zahl, Auswahl, Tabelle mit Spalten, Bild) über "+",
// ein Beispielbild als Vorlage und die SI-Zeile mit Platzhaltern. Eingebaute Methoden lassen sich kopieren.
import * as fs from "fs";
import * as path from "path";
import { ipcRenderer } from "electron";
import { MethodDef, FieldDef, FieldType, ColumnDef } from "./model";
import { allMethods, saveCustomMethod, deleteCustomMethod, methodsFolder } from "./methods";
import { lineHtml } from "./format";

function h<K extends keyof HTMLElementTagNameMap>(tag: K, style = "", text = ""): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag); if (style) el.style.cssText = style; if (text) el.textContent = text; return el;
}
const BTN = "padding:4px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;color:#222;cursor:pointer;font-size:12px;white-space:nowrap;";
const BTN_P = "padding:4px 11px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;font-size:12px;white-space:nowrap;";
const INP = "padding:3px 6px;border:1px solid #d5d5d5;border-radius:5px;font-size:12px;box-sizing:border-box;min-width:0;";
const TYPES: { v: FieldType; label: string }[] = [
    { v: "text", label: "Text" }, { v: "number", label: "Number" }, { v: "choice", label: "Choice" }, { v: "table", label: "Table (rows)" }, { v: "image", label: "Picture / file" }];

export const slug = (s: string) => s.normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "field";
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

export function openMethodEditor(selectId?: string) {
    document.getElementById("chem-method-editor")?.remove();
    const back = h("div", "position:fixed;inset:0;z-index:2600;background:rgba(30,34,42,0.45);display:flex;justify-content:center;align-items:stretch;padding:40px;box-sizing:border-box;");
    back.id = "chem-method-editor";
    const win = h("div", "flex:1;max-width:1100px;display:flex;flex-direction:column;background:#f6f7f9;border-radius:12px;overflow:hidden;box-shadow:0 14px 50px rgba(0,0,0,0.3);font:13px 'Segoe UI',Arial,sans-serif;color:#222;");
    const top = h("div", "display:flex;align-items:center;gap:8px;padding:10px 14px;background:#fff;border-bottom:1px solid #e3e3e3;");
    top.appendChild(h("div", "font-size:15px;font-weight:700;margin-right:auto;", "Measurement methods"));
    const folder = h("button", BTN, "Open folder");
    folder.title = "Your methods are JSON files in this folder – share them with colleagues";
    folder.onclick = () => { fs.mkdirSync(methodsFolder(), { recursive: true }); ipcRenderer.invoke("open-path", methodsFolder()); };
    const close = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.getElementById("chem-prompt")) { e.stopPropagation(); close(); } };
    addEventListener("keydown", onKey, true);
    const x = h("button", BTN, "×"); x.onclick = close;
    top.append(folder, x);
    const body = h("div", "flex:1;display:flex;min-height:0;");
    const side = h("div", "width:220px;flex:none;overflow:auto;background:#fff;border-right:1px solid #e3e3e3;padding:8px;");
    const main = h("div", "flex:1;overflow:auto;padding:14px 18px;");
    body.append(side, main);
    win.append(top, body);
    back.appendChild(win);
    back.onmousedown = e => { if (e.target === back) close(); };
    document.body.appendChild(back);

    let selected = selectId ?? allMethods()[0]?.id;
    const drawSide = () => {
        side.innerHTML = "";
        const nw = h("button", BTN_P + "width:100%;margin-bottom:8px;", "+ New method");
        nw.onclick = () => edit({ id: "", label: "", fields: [], line: "", custom: true }, true);
        side.appendChild(nw);
        let group = "";
        for (const m of allMethods()) {
            const g = m.custom ? "Your methods" : "Built-in";
            if (g !== group) { group = g; side.appendChild(h("div", "font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#888;padding:8px 6px 3px;", g)); }
            const it = h("div", `padding:4px 8px;border-radius:5px;cursor:pointer;${m.id === selected ? "background:#e8eefc;" : ""}`, m.label);
            it.onclick = () => { selected = m.id; drawSide(); show(m); };
            side.appendChild(it);
        }
    };

    // Ansicht einer Methode (eingebaut: nur lesen + kopieren)
    function show(m: MethodDef) {
        if (m.custom) return edit(clone(m), false);
        main.innerHTML = "";
        main.appendChild(h("div", "font-size:17px;font-weight:700;margin-bottom:4px;", m.label));
        main.appendChild(h("div", "color:#666;margin-bottom:12px;", "Built-in method. Copy it to change fields or the SI line – your copy replaces it everywhere."));
        const ul = h("ul", "margin:0 0 12px 18px;padding:0;line-height:1.6;");
        for (const f of m.fields) ul.appendChild(h("li", "", `${f.label} – ${TYPES.find(t => t.v === f.type)?.label}${f.unit ? ` (${f.unit})` : ""}${f.columns ? ": " + f.columns.map(c => c.label).join(", ") : ""}`));
        main.appendChild(ul);
        main.appendChild(h("div", "font-size:11px;color:#666;", "SI line"));
        main.appendChild(h("code", "display:block;background:#fff;border:1px solid #e3e3e3;border-radius:6px;padding:6px 8px;margin:3px 0 10px;white-space:pre-wrap;", m.line));
        main.appendChild(preview(m));
        const cp = h("button", BTN_P + "margin-top:12px;", "Copy and edit");
        cp.onclick = () => { const c = clone(m); c.custom = true; c.label = m.label; edit(c, false, true); };
        main.appendChild(cp);
    }

    // Bearbeiten
    function edit(m: MethodDef, isNew: boolean, isCopy = false) {
        main.innerHTML = "";
        main.appendChild(h("div", "font-size:17px;font-weight:700;margin-bottom:10px;", isNew ? "New method" : isCopy ? `Your version of ${m.label}` : m.label));
        const row = (label: string, el: HTMLElement, hint = "") => {
            const w = h("label", "display:flex;flex-direction:column;gap:2px;font-size:11px;color:#666;margin-bottom:8px;");
            w.append(document.createTextNode(label), el);
            if (hint) w.appendChild(h("span", "color:#999;", hint));
            return w;
        };
        const name = h("input", INP + "width:260px;"); name.value = m.label; name.placeholder = "e.g. Raman, DSC, TGA, GPC";
        const group = h("input", INP + "width:160px;"); group.value = m.group ?? ""; group.placeholder = "NMR, MS, Optical …";
        const headRow = h("div", "display:flex;gap:14px;");
        headRow.append(row("Name", name), row("Group", group));
        main.appendChild(headRow);

        // Felder
        main.appendChild(h("div", "font-weight:700;margin:6px 0 4px;", "Fields"));
        const fieldsBox = h("div", "display:flex;flex-direction:column;gap:6px;");
        main.appendChild(fieldsBox);
        const drawFields = () => {
            fieldsBox.innerHTML = "";
            m.fields.forEach((f, i) => fieldsBox.appendChild(fieldRow(f, i)));
            const add = h("button", BTN, "+ Field");
            add.onclick = () => { m.fields.push({ key: uniqueKey("field"), label: "", type: "text" }); drawFields(); };
            fieldsBox.appendChild(add);
            chips();
            update();
        };
        const uniqueKey = (base: string) => { let k = base, n = 2; while (m.fields.some(f => f.key === k)) k = `${base}${n++}`; return k; };
        function fieldRow(f: FieldDef, i: number): HTMLElement {
            const box = h("div", "background:#fff;border:1px solid #e1e4ea;border-radius:8px;padding:7px 9px;");
            const line = h("div", "display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;");
            const label = h("input", INP + "width:170px;"); label.value = f.label; label.placeholder = "Heading, e.g. Heating rate";
            const key = h("input", INP + "width:110px;font-family:monospace;"); key.value = f.key; key.title = "Placeholder name in the SI line: {" + f.key + "}";
            label.oninput = () => {
                const auto = !f.label || f.key === slug(f.label) || /^field\d*$/.test(f.key);
                f.label = label.value;
                if (auto && label.value) { const k = slug(label.value); f.key = m.fields.some(q => q !== f && q.key === k) ? `${k}${i + 1}` : k; key.value = f.key; }
                chips(); update();
            };
            key.oninput = () => { f.key = key.value.trim().replace(/[^\w.-]/g, ""); chips(); update(); };
            const type = h("select", INP + "width:120px;");
            for (const t of TYPES) { const o = h("option"); o.value = t.v; o.textContent = t.label; type.appendChild(o); }
            type.value = f.type;
            type.onchange = () => { f.type = type.value as FieldType; if (f.type === "table" && !f.columns) f.columns = [{ key: "value", label: "Value" }]; drawFields(); };
            const unit = h("input", INP + "width:70px;"); unit.value = f.unit ?? ""; unit.placeholder = "unit";
            unit.oninput = () => { f.unit = unit.value || undefined; };
            const lab = (t: string, el: HTMLElement) => { const w = h("label", "display:flex;flex-direction:column;gap:2px;font-size:10.5px;color:#777;"); w.append(document.createTextNode(t), el); return w; };
            line.append(lab("Heading", label), lab("Placeholder", key), lab("Type", type));
            if (f.type !== "table" && f.type !== "image") line.appendChild(lab("Unit", unit));
            if (f.type === "choice") {
                const opts = h("input", INP + "width:220px;"); opts.value = (f.options ?? []).join(", "); opts.placeholder = "Options, comma-separated";
                opts.oninput = () => { f.options = opts.value.split(",").map(s => s.trim()).filter(Boolean); };
                line.appendChild(lab("Options", opts));
            }
            const up = h("button", BTN, "↑"); up.disabled = i === 0; up.onclick = () => { [m.fields[i - 1], m.fields[i]] = [m.fields[i], m.fields[i - 1]]; drawFields(); };
            const rm = h("button", BTN, "×"); rm.title = "Remove the field"; rm.onclick = () => { m.fields.splice(i, 1); drawFields(); };
            line.append(h("span", "flex:1;"), up, rm);
            box.appendChild(line);
            if (f.type === "table") box.appendChild(columnsEditor(f));
            return box;
        }
        function columnsEditor(f: FieldDef): HTMLElement {
            const w = h("div", "margin-top:6px;padding-left:12px;border-left:3px solid #e8eefc;");
            w.appendChild(h("div", "font-size:11px;color:#666;margin-bottom:3px;", "Columns"));
            const cols = h("div", "display:flex;gap:6px;flex-wrap:wrap;align-items:center;");
            const draw = () => {
                cols.innerHTML = "";
                (f.columns ?? []).forEach((c: ColumnDef, i) => {
                    const cell = h("div", "display:flex;gap:2px;align-items:center;background:#f6f7f9;border-radius:6px;padding:2px 4px;");
                    const l = h("input", INP + "width:100px;"); l.value = c.label; l.placeholder = "Heading";
                    l.oninput = () => { const auto = !c.label || c.key === slug(c.label); c.label = l.value; if (auto) c.key = slug(l.value); rowTpl.placeholder = defaultRow(f); update(); };
                    const rm = h("a", "color:#b42318;cursor:pointer;padding:0 3px;", "×"); rm.onclick = () => { f.columns!.splice(i, 1); draw(); update(); };
                    cell.append(l, rm); cols.appendChild(cell);
                });
                const add = h("button", BTN, "+ Column");
                add.onclick = () => { (f.columns ??= []).push({ key: `col${(f.columns?.length ?? 0) + 1}`, label: "" }); draw(); };
                cols.appendChild(add);
            };
            draw();
            const rowTpl = h("input", INP + "width:360px;font-family:monospace;"); rowTpl.value = f.row ?? ""; rowTpl.placeholder = defaultRow(f);
            rowTpl.oninput = () => { f.row = rowTpl.value || undefined; update(); };
            const join = h("input", INP + "width:50px;font-family:monospace;"); join.value = f.join ?? ", ";
            join.oninput = () => { f.join = join.value; update(); };
            const r = h("div", "display:flex;gap:10px;margin-top:6px;align-items:flex-end;");
            const lab = (t: string, el: HTMLElement) => { const x = h("label", "display:flex;flex-direction:column;gap:2px;font-size:10.5px;color:#777;"); x.append(document.createTextNode(t), el); return x; };
            r.append(lab("One row in the SI line", rowTpl), lab("Between rows", join));
            w.append(cols, r);
            return w;
        }
        const defaultRow = (f: FieldDef) => (f.columns ?? []).map((c, i) => i === 0 ? `{${c.key}}` : `[ ({${c.key}})]`).join("");

        // Beispielbild
        main.appendChild(h("div", "font-weight:700;margin:14px 0 4px;", "Example picture"));
        const pic = h("div", "display:flex;gap:10px;align-items:center;");
        const drawPic = () => {
            pic.innerHTML = "";
            if (m.example) {
                const img = h("img", "max-width:260px;max-height:140px;border:1px solid #e3e3e3;border-radius:6px;background:#fff;");
                img.src = "file://" + path.join(methodsFolder(), m.example);
                const rm = h("button", BTN, "Remove"); rm.onclick = () => { m.example = undefined; drawPic(); };
                pic.append(img, rm);
            } else {
                const add = h("button", BTN, "+ Picture");
                add.title = "A picture of how this measurement usually looks (e.g. a spectrum from the instrument) – shown as a guide";
                add.onclick = async () => {
                    const ps: string[] | null = await ipcRenderer.invoke("dialog-open-analytics", false);
                    if (!ps?.[0]) return;
                    fs.mkdirSync(methodsFolder(), { recursive: true });
                    const n = `example-${Date.now().toString(36)}${path.extname(ps[0]).toLowerCase()}`;
                    fs.copyFileSync(ps[0], path.join(methodsFolder(), n));
                    m.example = n; drawPic();
                };
                pic.append(add, h("span", "color:#888;font-size:12px;", "Optional: how the data looks, as a guide when filling it in."));
            }
        };
        drawPic();
        main.appendChild(pic);

        // SI-Zeile
        main.appendChild(h("div", "font-weight:700;margin:14px 0 4px;", "SI line"));
        const chipBox = h("div", "display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px;");
        const line = h("textarea", INP + "width:100%;height:54px;font-family:monospace;resize:vertical;");
        line.value = m.line; line.placeholder = "e.g. DSC ({rate} K/min): T<sub>g</sub> = {tg} °C";
        line.oninput = () => { m.line = line.value; update(); };
        const chips = () => {
            chipBox.innerHTML = "";
            for (const f of m.fields.filter(q => q.type !== "image" && q.key)) {
                const c = h("button", "padding:1px 7px;border:1px solid #c9d6f5;border-radius:10px;background:#eef2fc;color:#2a62d4;cursor:pointer;font-size:11px;font-family:monospace;", `{${f.key}}`);
                c.onclick = () => { const s = line.selectionStart ?? line.value.length; line.setRangeText(`{${f.key}}`, s, line.selectionEnd ?? s, "end"); line.focus(); m.line = line.value; update(); };
                chipBox.appendChild(c);
            }
        };
        main.append(chipBox, line,
            h("div", "color:#888;font-size:11.5px;margin-top:3px;", "{placeholder} inserts a value. [ … ] is left out when a value inside is empty. <i>, <sup>, <sub> for italics and super-/subscript. \\[ and \\] for square brackets."));
        const prevBox = h("div", "margin-top:10px;");
        main.appendChild(prevBox);
        const update = () => { prevBox.innerHTML = ""; prevBox.appendChild(preview(m)); };

        // Speichern
        const actions = h("div", "display:flex;gap:8px;margin-top:16px;");
        const status = h("span", "color:#b45309;font-size:12px;align-self:center;");
        const save = h("button", BTN_P, "Save");
        save.onclick = () => {
            m.label = name.value.trim(); m.group = group.value.trim() || undefined;
            if (!m.label) { status.textContent = "Give the method a name."; return; }
            if (m.fields.some(f => !f.key)) { status.textContent = "Every field needs a placeholder name."; return; }
            if (!m.id) { let id = "my-" + slug(m.label), n = 2; while (allMethods().some(q => q.id === id)) id = `my-${slug(m.label)}-${n++}`; m.id = id; }
            if (!m.line.trim()) m.line = `${m.label}: ` + m.fields.filter(f => f.type !== "image").map(f => `{${f.key}}`).join(", ");
            saveCustomMethod(m);
            selected = m.id; drawSide(); edit(clone(allMethods().find(q => q.id === m.id)!), false);
        };
        actions.append(save);
        if (m.custom && !isNew && !isCopy) {
            const del = h("button", BTN, "Delete");
            del.onclick = () => {
                if (del.textContent === "Delete") { del.textContent = "Delete? Entries keep their values"; del.style.color = "#b42318"; return; }
                deleteCustomMethod(m.id); selected = allMethods()[0]?.id; drawSide(); show(allMethods()[0]);
            };
            actions.appendChild(del);
        }
        actions.appendChild(status);
        main.appendChild(actions);
        drawFields();
    }

    // Vorschau der SI-Zeile mit Beispielwerten (die Überschriften)
    function preview(m: MethodDef): HTMLElement {
        const values: Record<string, string | string[][]> = {};
        for (const f of m.fields) {
            if (f.type === "table") values[f.key] = [0, 1].map(r => (f.columns ?? []).map(c => `${c.label || c.key}${r + 1}`));
            else if (f.type !== "image") values[f.key] = f.options?.find(Boolean) ?? (f.label || f.key);
        }
        const box = h("div", "background:#fff;border:1px dashed #cfd6e4;border-radius:6px;padding:7px 9px;");
        box.appendChild(h("div", "font-size:10.5px;color:#888;margin-bottom:2px;", "Preview with sample values"));
        const p = h("div", "font-family:'Times New Roman',serif;font-size:13.5px;");
        try { p.innerHTML = lineHtml(m, { id: "p", method: m.id, values, files: [], created: 0 }, { formula: "C9H10O2" }) || "–"; } catch { p.textContent = "–"; }
        box.appendChild(p);
        return box;
    }

    drawSide();
    const first = allMethods().find(q => q.id === selected) ?? allMethods()[0];
    if (first) show(first);
}
