// src/ui/orbital-menu.ts
import { state } from "../state";
import { Graphic } from "../types";
import { setActiveShape, setGraphicSelectListener } from "../graphics/graphics-tool";
import { primsToSVG } from "../graphics/primitives";
import { ORBITALS, ORBITAL_GROUPS, ORBITAL_DEFAULTS, OrbitalSettings, orbitalSettings, saveOrbitalSettings,
         buildOrbital } from "../graphics/orbitals";
import { setMode } from "./toolbar";
import { uiState } from "../core/ui-state";

type Key = keyof OrbitalSettings;

const VIEWS: { label: string; tilt: number; spin: number }[] = [
    { label: "Front", tilt: 15, spin: 0 },
    { label: "Iso",   tilt: 28, spin: -35 },
    { label: "Top",   tilt: 90, spin: 0 },
];

function icon(key: string): string {
    const s = orbitalSettings;
    const g: Graphic = { id: 0, kind: "orbital", x1: 22, y1: 22, x2: 22, y2: 5, lineWidth: 1.1, color: "#000000",
                         orbital: key, orbStyle: s.orbStyle, tilt: s.tilt, spin: s.spin, lobeWidth: s.lobeWidth,
                         colorPos: s.colorPos, colorNeg: s.colorNeg, phaseFill: s.phaseFill, dashed: s.dashed, opacity: s.opacity };
    return `<svg viewBox="0 0 44 44" width="40" height="40">${primsToSVG(buildOrbital(g), "#000000", 1.1)}</svg>`;
}

export function initOrbitalMenu(render: () => void) {
    const dialog = document.getElementById("orbital-dialog");
    const panel = document.getElementById("orbital-panel");
    if (!dialog || !panel) return;

    document.getElementById("btn-orbitals")?.addEventListener("click", () => {
        const open = dialog.style.display === "block";
        dialog.style.display = open ? "none" : "block";
        if (!open) { refreshIcons(); syncFields(selectedOrbitals()[0]); }
    });
    document.getElementById("orbital-close")?.addEventListener("click", () => { dialog.style.display = "none"; });

    const selectedOrbitals = () =>
        state.getGraphics().filter(g => g.kind === "orbital" && state.getSelectedGraphicIds().has(g.id));

    // Änderung -> Vorgabe für neue Orbitale UND ausgewählte Orbitale
    let undoArmed = true;
    function apply(patch: Partial<OrbitalSettings>, iconsToo = true) {
        const sel = selectedOrbitals();
        if (sel.length && undoArmed) { state.saveState(); undoArmed = false; }
        Object.assign(orbitalSettings, patch); saveOrbitalSettings();
        sel.forEach(g => Object.assign(g, patch));
        if (iconsToo) refreshIcons();
        render();
    }
    const rearm = () => { undoArmed = true; };

    // ---------- Aufbau ----------
    panel.innerHTML = "";
    const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };
    const heading = (t: string, upper = true) => {
        const h = document.createElement("div"); h.textContent = t;
        css(h, `font-size:11px;font-weight:700;letter-spacing:0.04em;${upper ? "text-transform:uppercase;" : ""}color:#666;margin:10px 0 4px;`);
        panel.appendChild(h);
    };
    const btnCss = "display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:3px 2px;" +
                   "border:1px solid #ddd;border-radius:7px;background:#fff;cursor:pointer;font-size:10px;line-height:1.1;";

    const presetButtons: HTMLButtonElement[] = [];
    ORBITAL_GROUPS.forEach(gr => {
        const list = ORBITALS.filter(o => o.group === gr.id);
        heading(gr.title, false);
        const wrap = css(document.createElement("div"), "display:grid;grid-template-columns:repeat(5,1fr);gap:4px;");
        list.forEach(o => {
            const b = document.createElement("button");
            b.dataset.orbital = o.key; b.title = `${o.label} – click on canvas to place, drag to size/rotate`;
            css(b, btnCss);
            b.onclick = () => {
                orbitalSettings.orbital = o.key; saveOrbitalSettings();
                state.clearGraphicSelection();
                setActiveShape("orbital"); setMode("shape", "btn-orbitals");
                highlightPreset(); render();
            };
            presetButtons.push(b); wrap.appendChild(b);
        });
        panel.appendChild(wrap);
    });
    function refreshIcons() {
        presetButtons.forEach(b => {
            const o = ORBITALS.find(q => q.key === b.dataset.orbital)!;
            b.innerHTML = icon(o.key) + `<span style="white-space:nowrap;">${o.html}</span>`;
        });
        highlightPreset();
    }
    function highlightPreset() {
        presetButtons.forEach(b => b.style.background = b.dataset.orbital === orbitalSettings.orbital ? "#dbeafe" : "#fff");
    }

    // Segment-Buttons
    const segments = (opts: { label: string; on: () => void; active: () => boolean }[]) => {
        const row = css(document.createElement("div"), "display:flex;gap:4px;");
        const bs = opts.map(o => {
            const b = document.createElement("button"); b.textContent = o.label;
            css(b, "flex:1;justify-content:center;border:1px solid #ddd;border-radius:6px;font-size:12px;padding:5px;cursor:pointer;");
            b.onclick = () => { o.on(); paint(); };
            row.appendChild(b); return b;
        });
        const paint = () => bs.forEach((b, i) => b.style.background = opts[i].active() ? "#dbeafe" : "#fff");
        paint(); panel.appendChild(row);
        return paint;
    };

    heading("Style");
    const paintStyle = segments((["glass", "comic", "flat"] as const).map(st => ({
        label: st[0].toUpperCase() + st.slice(1),
        on: () => { rearm(); apply({ orbStyle: st }); }, active: () => orbitalSettings.orbStyle === st })));

    heading("View");
    const paintView = segments(VIEWS.map(v => ({
        label: v.label, on: () => { rearm(); apply({ tilt: v.tilt, spin: v.spin }); syncFields(); },
        active: () => orbitalSettings.tilt === v.tilt && orbitalSettings.spin === v.spin })));

    // Felder
    const grid = css(document.createElement("div"),
        "margin-top:8px;display:grid;grid-template-columns:auto 72px;gap:6px;align-items:center;font-size:12px;");
    panel.appendChild(grid);
    const fields: Partial<Record<Key, HTMLInputElement | HTMLSelectElement>> = {};
    const label = (t: string, tip?: string) => { const l = document.createElement("span"); l.textContent = t; if (tip) l.title = tip; grid.appendChild(l); };

    const num = (key: Key, t: string, step: number, tip?: string) => {
        label(t, tip);
        const i = document.createElement("input"); i.type = "number"; i.step = String(step);
        css(i, "width:100%;padding:3px;box-sizing:border-box;");
        i.onfocus = rearm;
        i.oninput = () => { const v = parseFloat(i.value); if (!Number.isNaN(v)) { apply({ [key]: v } as any); paintView(); } };
        grid.appendChild(i); fields[key] = i;
    };
    num("tilt", "Tilt (°)", 5, "Viewing angle from above");
    num("spin", "Spin (°)", 5, "Rotation about the orbital's own z axis");
    num("lobeWidth", "Lobe width", 0.05, "Slimmer or fatter lobes (0.2 – 1.5)");
    num("opacity", "Opacity", 0.05);

    const color = (key: Key, t: string) => {
        label(t);
        const i = document.createElement("input"); i.type = "color";
        css(i, "width:100%;height:26px;padding:1px;box-sizing:border-box;");
        i.onfocus = rearm; i.onclick = rearm;
        i.oninput = () => apply({ [key]: i.value } as any);
        grid.appendChild(i); fields[key] = i;
    };
    color("colorPos", "Phase + color");
    color("colorNeg", "Phase − color");

    label("Fill");
    const sel = document.createElement("select");
    css(sel, "width:100%;padding:3px;box-sizing:border-box;font-size:11px;");
    [["both", "Both phases"], ["pos", "+ phase only"], ["none", "Outline only"]].forEach(([v, t]) => {
        const o = document.createElement("option"); o.value = v; o.textContent = t; sel.appendChild(o);
    });
    sel.onchange = () => { rearm(); apply({ phaseFill: sel.value as any }); };
    grid.appendChild(sel); fields.phaseFill = sel;

    label("Dashed outline");
    const dash = document.createElement("input"); dash.type = "checkbox"; css(dash, "justify-self:start;");
    dash.onchange = () => { rearm(); apply({ dashed: dash.checked }); };
    grid.appendChild(dash);

    const row = css(document.createElement("div"), "display:flex;gap:4px;margin-top:10px;");
    const mk = (t: string, fn: () => void) => {
        const b = document.createElement("button"); b.textContent = t;
        css(b, "flex:1;justify-content:center;border:1px solid #ddd;border-radius:6px;font-size:11px;padding:5px;cursor:pointer;");
        b.onclick = fn; row.appendChild(b);
    };
    mk("Swap phases", () => { rearm(); apply({ colorPos: orbitalSettings.colorNeg, colorNeg: orbitalSettings.colorPos }); syncFields(); });
    mk("Reset", () => {
        rearm();
        const { orbital, ...rest } = ORBITAL_DEFAULTS;
        apply(rest); syncFields();
    });
    panel.appendChild(row);

    heading("Layer");
    const paintLayer = segments([
        { label: "Behind atoms", on: () => setLayer(-1), active: () => layerOfSelection() < 0 },
        { label: "In front", on: () => setLayer(1), active: () => layerOfSelection() >= 0 },
    ]);
    function layerOfSelection() { const g = selectedOrbitals()[0]; return g ? (g.z ?? -1) : -1; }
    function setLayer(z: number) {
        const sel = selectedOrbitals(); if (!sel.length) return;
        state.saveState(); sel.forEach(g => g.z = z); render();
    }

    const haloGrid = css(document.createElement("div"),
        "margin-top:8px;display:grid;grid-template-columns:auto 72px;gap:6px;align-items:center;font-size:12px;");
    const hl = document.createElement("span"); hl.textContent = "Label halo";
    hl.title = "Fading white disc behind atom labels that sit on an orbital (0 = off)";
    const hi = document.createElement("input"); hi.type = "number"; hi.step = "0.1"; hi.min = "0"; hi.max = "1";
    css(hi, "width:100%;padding:3px;box-sizing:border-box;");
    hi.value = String(uiState.labelHalo);
    hi.oninput = () => { const v = parseFloat(hi.value); if (!Number.isNaN(v)) { uiState.labelHalo = Math.max(0, Math.min(1, v)); uiState.saveStyle(); render(); } };
    haloGrid.append(hl, hi);
    panel.appendChild(haloGrid);

    const hint = document.createElement("div");
    hint.innerHTML = "Click to place, drag to set size &amp; direction (Shift: 15° steps). " +
                     "Select with Lasso to edit (behind atoms: click the outline); changes apply to the selection and to new orbitals.";
    css(hint, "margin-top:10px;font-size:11px;color:#777;line-height:1.35;");
    panel.appendChild(hint);

    // ---------- Synchronisation ----------
    function syncFields(g?: Graphic) {
        if (g) {
            // Auswahl übernimmt die Felder, damit Änderungen relativ zu ihr passieren
            const pick: Key[] = ["orbStyle", "tilt", "spin", "lobeWidth", "colorPos", "colorNeg", "phaseFill", "dashed", "opacity"];
            pick.forEach(k => { const v = (g as any)[k]; if (v !== undefined) (orbitalSettings as any)[k] = v; });
        }
        const s = orbitalSettings;
        (["tilt", "spin", "lobeWidth", "opacity", "colorPos", "colorNeg", "phaseFill"] as Key[])
            .forEach(k => { const el = fields[k]; if (el) el.value = String(s[k]); });
        dash.checked = s.dashed;
        paintStyle(); paintView(); paintLayer();
    }

    setGraphicSelectListener(g => {
        if (!g || g.kind !== "orbital" || dialog.style.display !== "block") return;
        syncFields(g); refreshIcons();
    });

    refreshIcons(); syncFields();
}
