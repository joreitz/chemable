// src/ui/geometry-menu.ts
import { state } from "../state";
import { setMode } from "./toolbar";
import { GEOMETRIES, GeometryDef, GeometrySettings, geometrySettings, saveGeometrySettings, geometryDef,
         projectVerts, bondTypeForDepth, polyhedronEdges } from "../chemistry/coordination";
import { relayoutLast, canRelayoutLast, refreshGeometryPreview } from "../chemistry/coordination-tool";
import { uiState } from "../core/ui-state";

// Kleines Vorschaubild in der empfohlenen Ansicht der Geometrie
function icon(g: GeometryDef): string {
    const c = 22, L = 15;
    const P = projectVerts(g.verts, g.tilt, g.spin, g.spread ?? 0.3).map(p => ({ x: c + L * p.X, y: c - L * p.U, D: p.D }));
    let s = "";
    if (g.edges) polyhedronEdges(g, g.tilt, g.spin).forEach(e => {
        const a = P[e.i], b = P[e.j];
        s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#999" stroke-width="0.7"${e.hidden ? ' stroke-dasharray="2,1.5"' : ""}/>`;
    });
    P.forEach(p => {
        const t = bondTypeForDepth(p.D), dx = p.x - c, dy = p.y - c, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
        if (t === 5) s += `<polygon points="${c},${c} ${p.x + nx * 2.2},${p.y + ny * 2.2} ${p.x - nx * 2.2},${p.y - ny * 2.2}" fill="#222"/>`;
        else if (t === 6) for (let i = 1; i < 5; i++) {
            const f = i / 4, x = c + dx * f, y = c + dy * f, w = 0.5 + 1.8 * f;
            s += `<line x1="${x + nx * w}" y1="${y + ny * w}" x2="${x - nx * w}" y2="${y - ny * w}" stroke="#222" stroke-width="0.9"/>`;
        }
        else s += `<line x1="${c}" y1="${c}" x2="${p.x}" y2="${p.y}" stroke="#222" stroke-width="1.3"/>`;
        s += `<circle cx="${p.x}" cy="${p.y}" r="1.6" fill="#3d6be0"/>`;
    });
    s += `<circle cx="${c}" cy="${c}" r="2.4" fill="#f0912b"/>`;
    return `<svg viewBox="0 0 44 44" width="40" height="40">${s}</svg>`;
}

export function initGeometryMenu(render: () => void) {
    const dialog = document.getElementById("geometry-dialog");
    const panel = document.getElementById("geometry-panel");
    if (!dialog || !panel) return;

    document.getElementById("btn-geometry")?.addEventListener("click", () => {
        const open = dialog.style.display === "block";
        dialog.style.display = open ? "none" : "block";
        if (!open) { setMode("geometry", "btn-geometry"); syncFields(); }
    });
    document.getElementById("geometry-close")?.addEventListener("click", () => { dialog.style.display = "none"; });

    // Änderung -> Vorgabe UND (falls unverändert) die zuletzt platzierte Geometrie live anpassen
    let undoArmed = true;
    const rearm = () => { undoArmed = true; };
    function apply(patch: Partial<GeometrySettings>) {
        Object.assign(geometrySettings, patch); saveGeometrySettings();
        if (canRelayoutLast()) {
            if (undoArmed) { state.saveState(); undoArmed = false; }
            relayoutLast();
        }
        render();
    }

    const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };
    const heading = (t: string) => {
        const h = document.createElement("div"); h.textContent = t;
        css(h, "font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#666;margin:10px 0 4px;");
        panel.appendChild(h);
    };
    panel.innerHTML = "";

    heading("Templates");
    const wrap = css(document.createElement("div"), "display:grid;grid-template-columns:repeat(4,1fr);gap:4px;");
    const buttons: HTMLButtonElement[] = [];
    GEOMETRIES.forEach(g => {
        const b = document.createElement("button");
        b.dataset.geometry = g.key; b.title = g.label;
        css(b, "display:flex;flex-direction:column;align-items:center;gap:1px;padding:3px 2px;border:1px solid #ddd;" +
               "border-radius:7px;background:#fff;cursor:pointer;font-size:9.5px;line-height:1.1;text-align:center;");
        b.innerHTML = icon(g) + `<span>${g.label.replace(" (CN 8, bcc)", " (bcc)")}</span>`;
        b.onclick = () => {
            // Neue Geometrie startet in ihrer Lehrbuch-Ansicht
            Object.assign(geometrySettings, { geometry: g.key, tilt: g.tilt, spin: g.spin, spread: g.spread ?? 0.3, edges: g.edges });
            saveGeometrySettings();
            setMode("geometry", "btn-geometry");
            syncFields(); render();
        };
        buttons.push(b); wrap.appendChild(b);
    });
    panel.appendChild(wrap);

    heading("Orientation");
    const grid = css(document.createElement("div"),
        "display:grid;grid-template-columns:auto 80px;gap:6px;align-items:center;font-size:12px;");
    panel.appendChild(grid);
    const fields: Partial<Record<keyof GeometrySettings, HTMLInputElement>> = {};
    const row = (t: string, el: HTMLInputElement, tip?: string) => {
        const l = document.createElement("span"); l.textContent = t; if (tip) l.title = tip;
        css(el, el.type === "checkbox" ? "justify-self:start;" : "width:100%;padding:3px;box-sizing:border-box;");
        grid.append(l, el);
        return l;
    };
    const num = (key: "tilt" | "spin" | "spread" | "size", t: string, step: number, tip: string) => {
        const i = document.createElement("input"); i.type = "number"; i.step = String(step);
        i.onfocus = rearm;
        i.oninput = () => { const v = parseFloat(i.value); if (!Number.isNaN(v)) apply({ [key]: v }); };
        labels[key] = row(t, i, tip); fields[key] = i;
    };
    const labels: Partial<Record<string, HTMLSpanElement>> = {};
    num("tilt", "Tilt (°)", 5, "How much we look from above");
    num("spin", "Spin (°)", 5, "Rotation about the main symmetry axis (mouse wheel on the canvas, Shift: 5° steps)");
    num("spread", "Depth spread", 0.05, "Oblique offset between front and back ligands (0 = exact projection)");
    num("size", "Size (× bond)", 0.1, "Metal–ligand bond length relative to the normal bond length");

    const viewBtn = document.createElement("button");
    viewBtn.textContent = "Textbook view";
    css(viewBtn, "grid-column:1 / span 2;justify-content:center;border:1px solid #ddd;border-radius:6px;font-size:11px;padding:5px;cursor:pointer;background:#fff;");
    viewBtn.onclick = () => {
        rearm();
        const g = geometryDef(geometrySettings.geometry);
        apply({ tilt: g.tilt, spin: g.spin, spread: g.spread ?? 0.3 }); syncFields();
    };
    grid.appendChild(viewBtn);

    const text = (key: "center" | "ligand", t: string, tip: string) => {
        const i = document.createElement("input"); i.type = "text";
        i.onfocus = rearm;
        i.oninput = () => apply({ [key]: i.value });
        row(t, i, tip); fields[key] = i;
    };
    text("center", "Center label", "Used when placing on empty canvas (click an atom to use it as center)");
    text("ligand", "Ligand label", "Element or label for all ligands, e.g. Cl, N, CO");

    const edges = document.createElement("input"); edges.type = "checkbox";
    edges.onchange = () => { rearm(); apply({ edges: edges.checked }); };
    row("Polyhedron edges", edges, "Hidden edges are drawn dashed");

    const hint = document.createElement("div");
    hint.innerHTML = "Click on the canvas or on an atom (becomes the center). Drag to rotate in the plane " +
                     "(15° steps, Ctrl: free). Mouse wheel spins about the symmetry axis. " +
                     "Changes update the last placed geometry until you edit it. Eraser removes single edges.";
    css(hint, "margin-top:10px;font-size:11px;color:#777;line-height:1.35;");
    panel.appendChild(hint);

    function syncFields() {
        const s = geometrySettings;
        (["tilt", "spin", "spread", "size", "center", "ligand"] as const).forEach(k => { const el = fields[k]; if (el) el.value = String(s[k]); });
        edges.checked = s.edges;
        const ax = geometryDef(s.geometry).axis;
        if (labels.spin) labels.spin.textContent = `Spin about ${ax} (°)`;
        buttons.forEach(b => b.style.background = b.dataset.geometry === s.geometry ? "#dbeafe" : "#fff");
    }
    // Mausrad im Geometry-Modus: um die Symmetrieachse drehen (ein Undo-Schritt pro Dreh-Serie)
    let lastWheel = 0;
    document.getElementById("chemBoard")?.addEventListener("wheel", e => {
        if (uiState.editMode !== "geometry" || e.ctrlKey || e.metaKey) return;   // Strg+Rad zoomt
        e.preventDefault();
        e.stopImmediatePropagation();
        const now = Date.now(); if (now - lastWheel > 700) rearm(); lastWheel = now;
        const step = (e.shiftKey ? 5 : 15) * Math.sign(e.deltaY || e.deltaX);
        let spin = Math.round(geometrySettings.spin + step);
        spin = ((spin + 180) % 360 + 360) % 360 - 180;
        apply({ spin });
        refreshGeometryPreview(); syncFields(); render();
    }, { passive: false });

    syncFields();
}
