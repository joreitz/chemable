// src/ui/project-sidebar.ts
// Explorer links (wie in VS Code): Dateien des Projektordners, aktuelle Datei hervorgehoben,
// neue Zeichnung anlegen, Klick öffnet die Datei.
import * as path from "path";
import { project, onProjectChanged, getTree, TreeNode, openPath, openFolderDialog, setProjectDir, rescan, newDrawing, newTable, openTable, onFolderOpened, tableDrawing, renameProjectFile, trashProjectFile } from "../io/project";
import { askText } from "./prompt";
import { showProjectIntro } from "./project-intro";

const KEY = "chemable-explorer";
const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };
const BADGE: Record<string, [string, string]> = { ".chem": ["CHEM", "#3d6be0"], ".cdxml": ["CDX", "#8a5cd6"], ".chemtable": ["TAB", "#2a9d6a"] };

export function initProjectSidebar() {
    const el = document.getElementById("project-sidebar");
    if (!el) return;
    onFolderOpened(() => showProjectIntro());
    let visible = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "true"); } catch { return true; } })();
    const collapsed = new Set<string>();
    let creating: false | "drawing" | "table" = false;
    let explicit = false;      // ohne Projektordner nur zeigen, wenn ausdrücklich geöffnet

    const setVisible = (v: boolean) => {
        visible = v;
        try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ }
        draw();
    };
    document.getElementById("btn-project-toggle")?.addEventListener("click", () => { explicit = true; setVisible(el.style.display !== "flex"); });
    document.getElementById("btn-open-folder")?.addEventListener("click", () => { if (!visible) setVisible(true); });

    function iconBtn(text: string, title: string, fn: () => void) {
        const b = css(document.createElement("button"),
            "border:none;background:none;cursor:pointer;font-size:13px;padding:2px 5px;border-radius:4px;color:#555;");
        b.textContent = text; b.title = title; b.onclick = fn;
        b.onmouseenter = () => b.style.background = "rgba(0,0,0,0.06)";
        b.onmouseleave = () => b.style.background = "none";
        return b;
    }

    function fileRow(n: TreeNode, depth: number, child = false): HTMLElement {
        const row = css(document.createElement("div"),
            `display:flex;align-items:center;gap:6px;padding:3px 8px 3px ${10 + depth * 14}px;cursor:pointer;border-radius:5px;margin:0 4px;` +
            "white-space:nowrap;overflow:hidden;");
        if (child) {
            // Tabelle unter ihrer Zeichnung
            const hook = css(document.createElement("span"), "color:#bbb;flex:none;margin-right:-2px;");
            hook.textContent = "└";
            row.appendChild(hook);
        }
        row.title = n.path;
        if (n.dir) {
            const open = !collapsed.has(n.path);
            row.textContent = `${open ? "▾" : "▸"} ${n.name}`;
            row.style.fontWeight = "600"; row.style.color = "#444";
            row.onclick = () => { open ? collapsed.add(n.path) : collapsed.delete(n.path); draw(); };
            return row;
        }
        const ext = path.extname(n.name).toLowerCase();
        const [tag, color] = BADGE[ext] ?? ["FILE", "#888"];
        const badge = css(document.createElement("span"),
            `font-size:8.5px;font-weight:700;color:#fff;background:${color};border-radius:3px;padding:1px 3px;flex:none;`);
        badge.textContent = tag;
        const name = css(document.createElement("span"), "overflow:hidden;text-overflow:ellipsis;");
        name.textContent = n.name.replace(/\.(chem|cdxml|chemtable)$/i, "");
        row.append(badge, name);
        const current = n.path === project.file;
        if (current) {
            row.style.background = "#dbeafe";
            if (project.dirty) { const dot = css(document.createElement("span"), "margin-left:auto;color:#3d6be0;"); dot.textContent = "●"; dot.title = "Unsaved changes"; row.appendChild(dot); }
        } else {
            row.onmouseenter = () => row.style.background = "rgba(0,0,0,0.05)";
            row.onmouseleave = () => row.style.background = "";
        }
        if (ext === ".chemtable") row.onclick = () => openTable(n.path);
        else row.onclick = () => { if (!current) openPath(n.path); };
        row.oncontextmenu = e => { e.preventDefault(); fileMenu(n, e.clientX, e.clientY); };
        return row;
    }

    // Rechtsklick auf eine Datei: umbenennen, in den Papierkorb
    function fileMenu(n: TreeNode, x: number, y: number) {
        document.getElementById("chem-file-menu")?.remove();
        const m = css(document.createElement("div"), `position:fixed;left:${x}px;top:${y}px;z-index:2900;background:#fff;border:1px solid #ddd;` +
            "border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.16);padding:4px;font-size:12.5px;min-width:150px;");
        m.id = "chem-file-menu";
        const off = (ev: MouseEvent) => { if (!m.contains(ev.target as Node)) shut(); };
        const shut = () => { m.remove(); removeEventListener("mousedown", off, true); };
        const item = (label: string, fn: () => void, color = "#222") => {
            const it = css(document.createElement("div"), `padding:5px 10px;border-radius:5px;cursor:pointer;color:${color};`);
            it.textContent = label;
            it.onmouseenter = () => it.style.background = "#eef3ff"; it.onmouseleave = () => it.style.background = "";
            it.onclick = () => { shut(); fn(); };
            m.appendChild(it);
        };
        const base = n.name.replace(/\.(chem|cdxml|chemtable)$/i, "");
        item("Rename…", async () => {
            const v = await askText({ title: `Rename ${base}`, value: base, ok: "Rename",
                hint: n.name.toLowerCase().endsWith(".chemtable") ? undefined : "Reaction tables linked to this drawing are updated." });
            if (v && v !== base) renameProjectFile(n.path, v);
        });
        item("Move to trash", async () => {
            if (confirm(`Move "${n.name}" to the trash of your computer? You can restore it from there.`)) await trashProjectFile(n.path);
        }, "#b03a3a");
        document.body.appendChild(m);
        const r = m.getBoundingClientRect();
        if (r.bottom > innerHeight) m.style.top = `${Math.max(4, innerHeight - r.height - 4)}px`;
        setTimeout(() => addEventListener("mousedown", off, true), 0);
    }

    function draw() {
        const show = visible && (!!project.dir || explicit);
        el!.style.display = show ? "flex" : "none";
        if (!show) return;
        el!.innerHTML = "";
        const head = css(document.createElement("div"),
            "display:flex;align-items:center;gap:2px;padding:9px 8px 7px 12px;border-bottom:1px solid rgba(0,0,0,0.07);");
        const title = css(document.createElement("div"), "flex:1;font-weight:700;font-size:11px;letter-spacing:0.05em;text-transform:uppercase;color:#555;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;");
        title.textContent = project.dir ? path.basename(project.dir) : "Explorer";
        title.title = project.dir ?? "";
        head.appendChild(title);
        if (project.dir) {
            head.append(iconBtn("＋", "New drawing in this folder", () => { creating = "drawing"; draw(); }),
                        iconBtn("▦", "New reaction table in this folder", () => { creating = "table"; draw(); }),
                        iconBtn("?", "How projects work", () => showProjectIntro(true)),
                        iconBtn("⟳", "Refresh", () => rescan()),
                        iconBtn("✕", "Close folder", () => setProjectDir(null)));
        } else head.append(iconBtn("✕", "Hide explorer", () => setVisible(false)));
        el!.appendChild(head);

        const body = css(document.createElement("div"), "flex:1;overflow-y:auto;padding:6px 0;");
        el!.appendChild(body);

        if (!project.dir) {
            const msg = css(document.createElement("div"), "padding:12px;color:#666;line-height:1.45;");
            msg.textContent = "Open a project folder to keep drawings, ChemDraw files and later reaction tables together. " +
                              "Structures with the same name are linked across all files.";
            const b = css(document.createElement("button"),
                "margin:4px 12px;padding:6px 10px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;");
            b.textContent = "Open Folder…"; b.onclick = () => openFolderDialog();
            body.append(msg, b);
            return;
        }

        if (creating) {
            const inp = css(document.createElement("input"), "margin:2px 10px 6px;width:calc(100% - 20px);box-sizing:border-box;padding:4px 6px;font-size:12px;") as HTMLInputElement;
            const kind = creating;
            inp.placeholder = kind === "table" ? "Name of the new table, e.g. JR-042" : "Name of the new drawing";
            inp.onkeydown = async e => {
                e.stopPropagation();
                if (e.key === "Escape") { creating = false; draw(); }
                if (e.key === "Enter") {
                    creating = false; const v = inp.value; draw();
                    if (kind === "table") newTable(v); else await newDrawing(v);
                }
            };
            inp.onblur = () => { if (creating) { creating = false; draw(); } };
            body.appendChild(inp);
            setTimeout(() => inp.focus(), 0);
        }

        // Tabellen erscheinen eingerückt unter der Zeichnung, zu der sie gehören (wenn es die im Projekt gibt)
        const files: TreeNode[] = [];
        const collect = (nodes: TreeNode[]) => nodes.forEach(n => n.dir ? collect(n.children ?? []) : files.push(n));
        collect(getTree());
        const drawings = new Set(files.filter(f => !f.name.toLowerCase().endsWith(".chemtable")).map(f => path.resolve(f.path)));
        const under = new Map<string, TreeNode[]>(), nested = new Set<string>();
        for (const f of files) {
            if (!f.name.toLowerCase().endsWith(".chemtable")) continue;
            const d = tableDrawing(f.path);
            if (!d || !drawings.has(d)) continue;
            (under.get(d) ?? under.set(d, []).get(d)!).push(f);
            nested.add(f.path);
        }
        const walk = (nodes: TreeNode[], depth: number) => nodes.forEach(n => {
            if (nested.has(n.path)) return;
            body.appendChild(fileRow(n, depth));
            if (n.dir && !collapsed.has(n.path)) walk(n.children ?? [], depth + 1);
            for (const t of under.get(path.resolve(n.path)) ?? []) body.appendChild(fileRow(t, depth + 1, true));
        });
        walk(getTree(), 0);
        if (!getTree().length && !creating) {
            const msg = css(document.createElement("div"), "padding:10px 12px;color:#888;");
            msg.textContent = "No files yet. ＋ creates a drawing, ▦ a reaction table – or Save the current drawing into this folder.";
            body.appendChild(msg);
        }

        // Ungespeicherte/fremde Zeichnung unten anzeigen
        if (!project.file || !project.file.startsWith(project.dir)) {
            const foot = css(document.createElement("div"), "padding:7px 12px;border-top:1px solid rgba(0,0,0,0.07);color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;");
            foot.textContent = `${project.dirty ? "● " : ""}Open: ${project.file ? path.basename(project.file) + " (outside folder)" : (project.suggested ? path.basename(project.suggested) : "Untitled") + " – not saved yet"}`;
            el!.appendChild(foot);
        }
    }

    onProjectChanged(draw);
    draw();
}
