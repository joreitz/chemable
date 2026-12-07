// src/ui/reaction-graph.ts
// Reaktionsgraph über alle Ansatztabellen des Projekts: Verbindungen als Knoten (mit Strukturbild),
// dazwischen je Tabelle ein Reaktionskasten (Reagenzien, Bedingungen, Ausbeute). Spalten = Syntheseschritte.
// Klick auf eine Verbindung öffnet die Struktur, Klick auf eine Reaktion die Tabelle.
import * as path from "path";
import { project, projectCompounds, projectTableFiles, compoundKey, resolveMolar, openTable, Compound, rescan } from "../io/project";
import { readTable, computeTable, fmt, ReactionTable } from "../io/tables";
import { generateSVG } from "../export";
import { uiState } from "../core/ui-state";
import { goToCompound } from "./structure-menu";

interface CNode { kind: "c"; key: string; name: string; layer: number; order: number; x: number; y: number }
interface RNode { kind: "r"; file: string; t: ReactionTable; ins: string[]; outs: string[]; layer: number; order: number; x: number; y: number;
                  lines: string[]; yieldTxt: string }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const CW = 150, CH = 112, RW = 170, GAP_X = 46, GAP_Y = 26;

function reactionLines(t: ReactionTable): string[] {
    const amt = (e?: number) => e != null && e !== 1 ? ` (${fmt(e)} eq)` : "";
    const reag = t.rows.filter(r => (r.role === "reagent" || r.role === "catalyst") && r.name.trim())
        .map(r => r.name.trim() + (r.role === "catalyst" && r.equiv != null ? ` (${fmt(r.equiv * 100)} mol%)` : amt(r.equiv)));
    const solv = t.rows.filter(r => r.role === "solvent" && r.name.trim()).map(r => r.name.trim());
    const cond = t.notes.split(/\r?\n/).find(l => /^conditions:/i.test(l.trim()))?.replace(/^\s*conditions:\s*/i, "") ?? "";
    return [reag.join(", "), [solv.join("/"), cond].filter(Boolean).join(", ")].filter(Boolean);
}

export function buildGraph() {
    rescan();
    const compounds = projectCompounds();
    const cmap = new Map<string, Compound>(compounds.map(c => [c.key, c] as [string, Compound]));
    const cnodes = new Map<string, CNode>();
    const rnodes: RNode[] = [];
    const cnode = (name: string) => {
        const key = compoundKey(name);
        if (!cnodes.has(key)) cnodes.set(key, { kind: "c", key, name: cmap.get(key)?.name ?? name.trim(), layer: 0, order: 0, x: 0, y: 0 });
        return key;
    };
    for (const file of projectTableFiles()) {
        let t: ReactionTable;
        try { t = readTable(file); } catch { continue; }
        const ins = [...new Set(t.rows.filter(r => r.role === "reactant" && r.name.trim()).map(r => cnode(r.name)))];
        const outs = [...new Set(t.rows.filter(r => r.role === "product" && r.name.trim()).map(r => cnode(r.name)))];
        if (!ins.length && !outs.length) continue;
        const res = computeTable(t, n => resolveMolar(n, compounds));
        const ys = t.rows.filter(r => r.role === "product").map(r => res.get(r.id)?.yieldPct).filter((y): y is number => y != null);
        rnodes.push({ kind: "r", file, t, ins, outs, layer: 1, order: 0, x: 0, y: 0, lines: reactionLines(t),
                      yieldTxt: ys.length ? ys.map(y => `${fmt(y, 3)} %`).join(" / ") : "" });
    }

    // Spalten: Edukte links, Produkte rechts (längster Weg; Zyklen werden nach n Runden abgebrochen)
    for (let it = 0; it < cnodes.size + rnodes.length + 2; it++) {
        let changed = false;
        for (const r of rnodes) {
            const l = Math.max(-1, ...r.ins.map(k => cnodes.get(k)!.layer)) + 1;
            if (l > r.layer) { r.layer = l; changed = true; }
            for (const k of r.outs) { const c = cnodes.get(k)!; if (c.layer < r.layer + 1) { c.layer = r.layer + 1; changed = true; } }
        }
        if (!changed) break;
    }
    // Reihenfolge innerhalb der Spalten: Schwerpunkt der Nachbarn (einige Durchgänge)
    const all: (CNode | RNode)[] = [...cnodes.values(), ...rnodes];
    const maxL = Math.max(0, ...all.map(n => n.layer));
    const layers: (CNode | RNode)[][] = [...Array(maxL + 1)].map(() => []);
    all.forEach(n => layers[n.layer].push(n));
    layers.forEach(l => l.forEach((n, i) => n.order = i));
    const neighbours = (n: CNode | RNode): (CNode | RNode)[] => n.kind === "r"
        ? [...n.ins, ...n.outs].map(k => cnodes.get(k)!)
        : rnodes.filter(r => r.ins.includes(n.key) || r.outs.includes(n.key));
    for (let pass = 0; pass < 4; pass++) {
        for (const l of layers) {
            const bc = (n: CNode | RNode) => { const nb = neighbours(n); return nb.length ? nb.reduce((s, m) => s + m.order, 0) / nb.length : n.order; };
            l.sort((a, b) => bc(a) - bc(b)).forEach((n, i) => n.order = i);
        }
    }
    // Koordinaten
    let x = 20;
    const heights = layers.map(l => l.reduce((s, n) => s + (n.kind === "c" ? CH : 30 + 16 * n.lines.length + (n.yieldTxt ? 16 : 0)) + GAP_Y, 0));
    const H = Math.max(...heights, 200);
    layers.forEach((l, li) => {
        const w = l.some(n => n.kind === "r") ? RW : CW;
        let y = 20 + (H - heights[li]) / 2;
        for (const n of l) {
            const h = n.kind === "c" ? CH : 30 + 16 * n.lines.length + (n.yieldTxt ? 16 : 0);
            n.x = x + (w - (n.kind === "c" ? CW : RW)) / 2; n.y = y;
            y += h + GAP_Y;
        }
        x += w + GAP_X;
    });
    return { cnodes, rnodes, width: x, height: H + 40, cmap };
}

export function openReactionGraph() {
    if (!project.dir) { alert("Open a project folder first – the graph connects the reaction tables in it."); return; }
    document.getElementById("chem-reaction-graph")?.remove();
    const g = buildGraph();
    const back = document.createElement("div");
    back.id = "chem-reaction-graph";
    back.style.cssText = "position:fixed;inset:0;z-index:2900;background:rgba(40,44,52,0.5);display:flex;align-items:center;justify-content:center;";
    const box = document.createElement("div");
    box.style.cssText = "background:#fff;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,0.35);width:min(1200px,94vw);height:min(760px,88vh);" +
                        "display:flex;flex-direction:column;font:12px sans-serif;overflow:hidden;";
    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #eee;";
    head.innerHTML = `<b style="font-size:14px;">Reaction graph</b><span style="color:#777;">${g.rnodes.length} reaction${g.rnodes.length === 1 ? "" : "s"} in ${esc(path.basename(project.dir))} · click a compound to open its structure, a reaction to open its table</span><span style="flex:1"></span>`;
    const close = document.createElement("button");
    close.textContent = "Close";
    close.style.cssText = "padding:4px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;";
    const shut = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } };
    addEventListener("keydown", onKey, true);
    close.onclick = shut;
    head.appendChild(close);

    const scroll = document.createElement("div");
    scroll.style.cssText = "flex:1;overflow:auto;position:relative;background:#fafbfc;";
    const canvas = document.createElement("div");
    canvas.style.cssText = `position:relative;width:${g.width}px;height:${g.height}px;`;

    if (!g.rnodes.length) {
        const hint = document.createElement("div");
        hint.style.cssText = "padding:30px;color:#666;line-height:1.6;";
        hint.innerHTML = "No reactions yet. Create reaction tables (Data → Reaction table) and mark reactants and products – " +
                         "compounds with the same name in several tables connect the steps.";
        scroll.appendChild(hint);
    }

    // Kanten (SVG unter den Knoten)
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", String(g.width)); svg.setAttribute("height", String(g.height));
    svg.style.cssText = "position:absolute;left:0;top:0;";
    svg.innerHTML = `<defs><marker id="rg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#555"/></marker></defs>`;
    const rh = (r: RNode) => 30 + 16 * r.lines.length + (r.yieldTxt ? 16 : 0);
    const curve = (x1: number, y1: number, x2: number, y2: number, arrow: boolean) => {
        const p = document.createElementNS(NS, "path"), mx = (x1 + x2) / 2;
        p.setAttribute("d", `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
        p.setAttribute("fill", "none"); p.setAttribute("stroke", "#888"); p.setAttribute("stroke-width", "1.4");
        if (arrow) p.setAttribute("marker-end", "url(#rg-arrow)");
        svg.appendChild(p);
    };
    for (const r of g.rnodes) {
        const cy = r.y + rh(r) / 2;
        for (const k of r.ins) { const c = g.cnodes.get(k)!; curve(c.x + CW, c.y + CH / 2, r.x, cy, false); }
        for (const k of r.outs) { const c = g.cnodes.get(k)!; curve(r.x + RW, cy, c.x - 2, c.y + CH / 2, true); }
    }
    canvas.appendChild(svg);

    // Verbindungen
    for (const c of g.cnodes.values()) {
        const el = document.createElement("div");
        const comp = g.cmap.get(c.key);
        const o = comp?.occurrences.find(q => q.atoms.length);
        el.style.cssText = `position:absolute;left:${c.x}px;top:${c.y}px;width:${CW}px;height:${CH}px;box-sizing:border-box;background:#fff;` +
            `border:1px solid ${o ? "#c9d6f2" : "#e3c9a0"};border-radius:8px;display:flex;flex-direction:column;align-items:center;padding:4px;cursor:${o ? "pointer" : "default"};`;
        const pic = document.createElement("div");
        pic.style.cssText = "flex:1;width:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;";
        if (o) {
            const s = generateSVG(o.atoms, o.bonds, new Set(o.atoms.map(a => a.id)), uiState.currentFontSize, { labels: false, graphics: false });
            pic.innerHTML = s;
            const se = pic.querySelector("svg");
            if (se) { se.removeAttribute("width"); se.removeAttribute("height"); se.style.cssText = "max-width:100%;max-height:100%;"; }
        } else pic.innerHTML = `<span style="color:#b45309;font-size:11px;">not drawn</span>`;
        const label = document.createElement("div");
        label.style.cssText = "font-weight:700;color:#2a62d4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;";
        label.textContent = c.name;
        const formula = document.createElement("div");
        formula.style.cssText = "color:#777;font-size:10.5px;";
        formula.textContent = comp?.formulas[0] ?? "";
        el.append(pic, label, formula);
        el.title = o ? `${c.name} – open the structure` : `${c.name} is not drawn in this project`;
        if (o) el.onclick = () => { shut(); goToCompound(c.name); };
        canvas.appendChild(el);
    }
    // Reaktionen
    for (const r of g.rnodes) {
        const el = document.createElement("div");
        el.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${RW}px;height:${rh(r)}px;box-sizing:border-box;background:#f3f7f4;` +
            "border:1px solid #bcd8c6;border-radius:6px;padding:5px 7px;cursor:pointer;line-height:16px;overflow:hidden;";
        el.innerHTML = `<div style="font-weight:700;color:#2a7a4f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.t.title || path.basename(r.file, ".chemtable"))}</div>` +
            r.lines.map(l => `<div style="color:#333;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${esc(l)}">${esc(l)}</div>`).join("") +
            (r.yieldTxt ? `<div style="color:#2a7a4f;font-weight:600;">${esc(r.yieldTxt)}</div>` : "");
        el.title = `Open the table ${path.basename(r.file)}`;
        el.onclick = () => { shut(); openTable(r.file); };
        canvas.appendChild(el);
    }
    scroll.appendChild(canvas);
    box.append(head, scroll);
    back.appendChild(box);
    back.onclick = e => { if (e.target === back) shut(); };
    document.body.appendChild(back);
}
