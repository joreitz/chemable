// src/ui/template-menu.ts
// Templates-Menü: Suchfeld, Ringe, 3D-Vorlagen, eigene Vorlagen und Reste aus dem Residues-Ordner.
import { BUILTIN_TEMPLATES, MOLECULE_TEMPLATES, TemplateData } from "../templates";
import { insertTemplate, insertTemplateData } from "../chemistry/template-manager";
import { mergeUserTemplates, deleteUserTemplate, loadUserTemplates } from "../chemistry/user-templates";
import { getResidues, onResiduesChanged, residueTemplate, labelTemplate, openResiduesFolder, Residue } from "../chemistry/residues";
import { crossingBands, visiblePieces } from "../core/bond-crossings";
import { Atom, Bond } from "../types";

let renderFn: () => void = () => {};
let query = "";

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[\s\-,()[\]]/g, "");

// Kleines Vorschaubild (SVG), mit Lücken an Kreuzungen wie in der Zeichnung
export function templateThumb(t: TemplateData, W = 84, Hh = 54): string {
    if (!t.atoms.length) return "";
    const xs = t.atoms.map(a => a.x), ys = t.atoms.map(a => a.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const ref = t.refLen ?? 60, pad = 8;
    const k = Math.min(20 / ref, (W - 2 * pad) / ((maxX - minX) || 1), (Hh - 2 * pad) / ((maxY - minY) || 1));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const P = new Map(t.atoms.map(a => [a.id, { x: W / 2 + (a.x - cx) * k, y: Hh / 2 + (a.y - cy) * k }]));
    const labelled = new Set(t.atoms.filter(a => a.customLabel || a.element !== "C").map(a => a.id));
    const atoms = t.atoms.map(a => ({ ...a, ...P.get(a.id)! })) as Atom[];
    const bands = crossingBands(t.bonds as Bond[], atoms, { lineWidth: 1.2, spacing: 2.5 });
    const f = (v: number) => v.toFixed(1);
    let out = "", texts = "";
    for (const b of t.bonds as Bond[]) {
        const p = P.get(b.id1), q = P.get(b.id2);
        if (!p || !q) continue;
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1, ux = (q.x - p.x) / len, uy = (q.y - p.y) / len, nx = -uy, ny = ux;
        const s1 = labelled.has(b.id1) ? 4.5 : 0, s2 = labelled.has(b.id2) ? 4.5 : 0;
        const x1 = p.x + ux * s1, y1 = p.y + uy * s1, x2 = q.x - ux * s2, y2 = q.y - uy * s2;
        if (b.type === 5) {
            out += `<polygon points="${f(x1)},${f(y1)} ${f(x2 + nx * 2)},${f(y2 + ny * 2)} ${f(x2 - nx * 2)},${f(y2 - ny * 2)}" fill="currentColor"/>`;
            continue;
        }
        const lines = b.type === 2 ? [-1.25, 1.25] : b.type === 3 ? [-2.2, 0, 2.2] : [0];
        const bb = bands.get(b);
        for (const o of lines) {
            const ax = x1 + nx * o, ay = y1 + ny * o, bx = x2 + nx * o, by = y2 + ny * o;
            for (const [t0, t1] of bb ? visiblePieces(ax, ay, bx, by, bb) : [[0, 1]])
                out += `<line x1="${f(ax + (bx - ax) * t0)}" y1="${f(ay + (by - ay) * t0)}" x2="${f(ax + (bx - ax) * t1)}" y2="${f(ay + (by - ay) * t1)}"/>`;
        }
    }
    for (const a of t.atoms) {
        if (!labelled.has(a.id)) continue;
        const p = P.get(a.id)!, txt = (a.customLabel || a.element).replace(/[_^]\(?|\)/g, "");
        texts += `<text x="${f(p.x)}" y="${f(p.y + 3)}">${esc(txt.length > 5 ? txt.slice(0, 5) + "…" : txt)}</text>`;
    }
    return `<svg width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}">` +
           `<g stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none">${out}</g>` +
           `<g font-size="8" text-anchor="middle" fill="currentColor" font-family="Arial, sans-serif">${texts}</g></svg>`;
}

// Vorlagen-Panel: klappt neben dem Ring-Werkzeug der Werkzeugleiste auf
function closeMenu() {
    const dd = document.getElementById("template-dropdown");
    if (dd?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    dd?.classList.remove("open");
    document.getElementById("btn-rail-templates")?.classList.remove("open");
}
function openMenu() {
    const dd = document.getElementById("template-dropdown");
    const btn = document.getElementById("btn-rail-templates");
    if (!dd) return;
    dd.classList.add("open");
    btn?.classList.add("open");
    const b = btn?.getBoundingClientRect();
    const top0 = (document.getElementById("menubar")?.getBoundingClientRect().bottom ?? 0) + 6;
    if (b && b.width) {
        const right = b.left > innerWidth / 2;          // Werkzeugleiste rechts angedockt
        dd.style.left = right ? `${Math.max(6, b.left - dd.offsetWidth - 8)}px` : `${b.right + 8}px`;
        dd.style.top = `${Math.max(top0, Math.min(b.top - 8, innerHeight - dd.offsetHeight - 10))}px`;
    } else { dd.style.left = "70px"; dd.style.top = `${top0}px`; }
}
export const isTemplateMenuOpen = () => !!document.getElementById("template-dropdown")?.classList.contains("open");
export function toggleTemplateMenu() { if (isTemplateMenuOpen()) closeMenu(); else focusTemplateSearch(); }

interface Item { key: string; name: string; sub?: string; data: TemplateData; run: () => void; del?: () => void; label?: () => void }

function sections(): { title: string; items: Item[]; empty?: string }[] {
    const tile = (name: string, data: TemplateData): Item =>
        ({ key: name, name, data, run: () => insertTemplate(name, renderFn) });
    const user = Object.keys(loadUserTemplates());
    const res = getResidues();
    const residueItem = (r: Residue): Item => ({
        key: r.names.join(" "), name: r.names[0], sub: r.ligand ? `${r.formula} · ligand` : r.formula, data: residueTemplate(r),
        run: () => insertTemplateData(residueTemplate(r), renderFn),
        label: () => insertTemplateData(labelTemplate(r.names[0]), renderFn),
    });
    return [
        { title: "Rings", items: BUILTIN_TEMPLATES.filter(t => t.group === "Rings").map(t => ({ ...tile(t.name, t.data), key: [t.name, ...t.aliases].join(" ") })) },
        { title: "3D", items: BUILTIN_TEMPLATES.filter(t => t.group === "3D").map(t => ({ ...tile(t.name, t.data), key: [t.name, ...t.aliases].join(" ") })) },
        { title: "Your templates", items: user.filter(n => MOLECULE_TEMPLATES[n]).map(n => ({ ...tile(n, MOLECULE_TEMPLATES[n]),
              del: () => { if (confirm(`Delete template "${n}"?`)) { deleteUserTemplate(n); refreshTemplateMenu(renderFn); } } })),
          empty: "Select a drawing, right-click → Save as template." },
        { title: "Residues", items: res.map(residueItem),
          empty: "Draw a group with an Attach bond, select it, right-click → Save as residue." },
    ];
}

function renderList() {
    const list = document.getElementById("tpl-list");
    if (!list) return;
    const q = norm(query);
    list.innerHTML = "";
    let first: Item | null = null;
    for (const sec of sections()) {
        // Gruppenname passt (z. B. "3d", "residues"): ganze Gruppe
        const items = q && !norm(sec.title).startsWith(q) ? sec.items.filter(it => norm(it.key).includes(q) || (it.sub && norm(it.sub).includes(q))) : sec.items;
        if (q && !items.length) continue;
        const h = document.createElement("div");
        h.className = "tpl-group";
        h.textContent = sec.title;
        if (sec.title === "Residues") {
            const a = document.createElement("span");
            a.className = "tpl-link"; a.textContent = "Folder…"; a.title = "Open the residues folder";
            a.onclick = e => { e.stopPropagation(); openResiduesFolder(); };
            h.appendChild(a);
        }
        list.appendChild(h);
        if (!items.length) {
            const e = document.createElement("div");
            e.className = "tpl-empty"; e.textContent = sec.empty ?? "";
            list.appendChild(e);
            continue;
        }
        const grid = document.createElement("div");
        grid.className = "tpl-grid";
        for (const it of items) {
            first ??= it;
            const el = document.createElement("div");
            el.className = "tpl-tile"; el.title = it.label ? `${it.name}: insert the structure` : it.name;
            el.innerHTML = templateThumb(it.data) + `<span class="tpl-name">${esc(it.name)}</span>` +
                           (it.sub ? `<span class="tpl-sub">${esc(it.sub)}</span>` : "");
            el.onclick = () => { closeMenu(); it.run(); };
            if (it.del) {
                const d = document.createElement("span");
                d.className = "tpl-del"; d.textContent = "×"; d.title = "Delete template";
                d.onclick = e => { e.stopPropagation(); it.del!(); };
                el.appendChild(d);
            }
            if (it.label) {
                const l = document.createElement("span");
                l.className = "tpl-as-label"; l.textContent = "Label";
                l.title = `Insert as label "${it.name}" (counts in formula and molar mass)`;
                l.onclick = e => { e.stopPropagation(); closeMenu(); it.label!(); };
                el.appendChild(l);
            }
            grid.appendChild(el);
        }
        list.appendChild(grid);
    }
    if (q && nameImporter) {
        // Keine Vorlage? Dann als Verbindungsname nachschlagen (KnowItAll-Datenbank, dann PubChem)
        const e = document.createElement("div");
        e.className = "tpl-lookup"; e.textContent = `Insert "${query.trim()}" by name${first ? "" : "  ↵"}`;
        e.title = "Look the name up (local database, then PubChem) and insert the structure";
        e.onclick = () => { const n = query.trim(); closeMenu(); nameImporter!(n); };
        list.appendChild(e);
    } else if (q && !first) {
        const e = document.createElement("div");
        e.className = "tpl-empty"; e.textContent = `Nothing found for "${query}".`;
        list.appendChild(e);
    }
    firstHit = first;
}

let nameImporter: ((name: string) => void) | null = null;
export function setNameImporter(fn: (name: string) => void) { nameImporter = fn; }
let firstHit: Item | null = null;

export function refreshTemplateMenu(render: () => void) {
    renderFn = render;
    const container = document.getElementById("template-dropdown");
    if (!container) return;
    if (!document.getElementById("tpl-search")) {
        container.innerHTML =
            `<input id="tpl-search" type="search" placeholder="Templates, residues or a name   Ctrl+T or /" autocomplete="off" spellcheck="false">` +
            `<div id="tpl-list"></div>`;
        const inp = document.getElementById("tpl-search") as HTMLInputElement;
        inp.addEventListener("input", () => { query = inp.value; renderList(); });
        inp.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.key === "Enter" && firstHit) { const it = firstHit; closeMenu(); it.run(); }
            else if (e.key === "Enter" && inp.value.trim() && nameImporter) { const n = inp.value.trim(); closeMenu(); nameImporter(n); }
            if (e.key === "Escape") { inp.value = ""; query = ""; renderList(); closeMenu(); }
        });
    }
    renderList();
}

export function focusTemplateSearch() {
    const inp = document.getElementById("tpl-search") as HTMLInputElement | null;
    if (!inp) return;
    openMenu();
    inp.focus(); inp.select();
}

export function initTemplateMenu(render: () => void) {
    mergeUserTemplates();
    refreshTemplateMenu(render);
    // Klick daneben schließt das Panel (das Ring-Werkzeug schaltet selbst um)
    addEventListener("mousedown", e => {
        const t = e.target as HTMLElement;
        if (isTemplateMenuOpen() && !t.closest("#template-dropdown, #btn-rail-templates")) {
            closeMenu();
            // Klick auf die Zeichenfläche schließt nur, statt gleich ein Atom zu setzen
            if (t.id === "chemBoard") { e.stopPropagation(); swallowUp = true; swallowClick = true; }
        }
    }, true);
    let swallowUp = false, swallowClick = false;
    addEventListener("mouseup", e => { if (swallowUp) { swallowUp = false; e.stopPropagation(); } }, true);
    addEventListener("click", e => { if ((e.target as HTMLElement).id === "chemBoard" && swallowClick) { swallowClick = false; e.stopPropagation(); } }, true);
    onResiduesChanged(() => refreshTemplateMenu(renderFn));

    const smilesDialog = document.getElementById('smiles-dialog');
    const smilesInput = document.getElementById('smiles-input') as HTMLInputElement;
    document.getElementById('smiles-btn-import')?.addEventListener('click', () => {
        const s = smilesInput.value.trim();
        if (s) insertTemplate(s, render);
        if (smilesDialog) smilesDialog.style.display = 'none';
    });
}
