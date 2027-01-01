// src/ui/eht-dialog.ts
// Fenster der EHT-Rechnung (Data → Orbitals (EHT)…): Struktur oder XYZ-Datei wählen, Niveauschema und MO-Liste;
// ein Klick auf ein MO öffnet es im Cube-Viewer. Gerechnet wird sofort bei jeder Änderung.
import { state } from "../state";
import { openLazyCubes } from "../cube_viewer";
import { getLive, getRecords, syncStructures } from "../chemistry/structures";
import { radicalCount } from "../chemistry/electrons";
import { calculate } from "../chemistry/eht/run";
import { moCube } from "../chemistry/eht/cube";
import { EhtGeometry, geometryFromDrawing, geometryFromXyz } from "../chemistry/eht/geometry";
import type { EhtResult } from "../chemistry/eht/index";

const OCC = "#4f46e5", SINGLE = "#d97706", EMPTY = "#9ca3af";
const SVG = "http://www.w3.org/2000/svg";
const COLS = "display:grid;grid-template-columns:62px 54px 20px 24px 1fr;gap:10px;align-items:center;";
const ev = (e: number) => e.toFixed(2).replace("-", "−");

let box: HTMLDivElement | null = null, warning: HTMLDivElement | null = null;
export function closeEhtDialog() { box?.remove(); warning?.remove(); box = warning = null; }

// Vor der ersten Rechnung: Hinweis, wie ungenau die Methode ist. Erst nach "Continue" wird gerechnet.
const LS_WARNED = "chemable.eht.warningHidden";
export function openEhtDialog() {
    closeEhtDialog();
    if (localStorage.getItem(LS_WARNED) === "1") { showEhtDialog(); return; }
    const back = warning = document.createElement("div");
    back.id = "eht-warning";
    back.style.cssText = "position:fixed;inset:0;z-index:2100;background:rgba(20,24,32,0.18);display:flex;align-items:flex-start;justify-content:center;";
    back.innerHTML = `
        <div style="margin-top:22vh;width:380px;padding:16px 18px 14px;background:#fff;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,0.18);font-size:13px;line-height:1.5;color:#222;">
            <div style="font-size:15px;font-weight:700;margin-bottom:6px;">Extended Hückel is a rough method</div>
            <div><b>Useful for:</b> shape, symmetry and approximate order of the orbitals.</div>
            <div><b>Not reliable:</b> energies, HOMO–LUMO gaps, spin states and close-lying levels.</div>
            <div style="margin-top:6px;">For numbers, use DFT or better.</div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:14px;">
                <label style="flex:1;display:flex;align-items:center;gap:6px;color:#666;cursor:pointer;"><input type="checkbox" style="margin:0;">Don't show again</label>
                <button data-no style="padding:5px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;">Cancel</button>
                <button data-yes class="btn-primary" style="width:auto;padding:5px 14px;margin:0;border-radius:6px;">Continue</button>
            </div>
        </div>`;
    document.body.appendChild(back);
    const yes = back.querySelector("[data-yes]") as HTMLButtonElement;
    yes.onclick = () => {
        if (back.querySelector("input")!.checked) localStorage.setItem(LS_WARNED, "1");
        closeEhtDialog();
        showEhtDialog();
    };
    (back.querySelector("[data-no]") as HTMLButtonElement).onclick = closeEhtDialog;
    back.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") closeEhtDialog(); });
    yes.focus();                                     // Enter bestätigt
}

function showEhtDialog() {
    box = document.createElement("div");
    box.id = "eht-dialog";
    box.className = "modal";
    // unter dem Cube-Viewer (2000), damit das Fenster nach dem Schließen des Viewers noch da ist
    box.style.cssText = "position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:800px;max-width:94vw;height:500px;max-height:90vh;" +
        "z-index:1990;padding:16px 18px;box-sizing:border-box;display:flex;flex-direction:column;font-size:13px;background:#fff;";
    box.innerHTML = `
        <h3 style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">Orbitals (extended Hückel)
            <button data-x style="background:none;border:none;font-size:18px;cursor:pointer;color:#666;padding:0 4px;" title="Close">×</button></h3>
        <div style="display:flex;gap:18px;flex:1;min-height:0;">
            <div style="width:178px;flex-shrink:0;display:flex;flex-direction:column;gap:9px;">
                <label>Structure<select data-src style="margin-top:3px;"></select></label>
                <button data-xyz class="tool-btn" style="justify-content:center;border:1px solid #ddd;" title="Use coordinates from a file, e.g. for metal complexes">XYZ file…</button>
                <input data-file type="file" accept=".xyz" style="display:none;">
                <div style="display:flex;gap:8px;">
                    <label style="flex:1;">Charge<input data-charge type="number" step="1" style="margin-top:3px;"></label>
                    <label style="flex:1;" title="Unpaired electrons. Empty: lowest possible, degenerate levels by Hund's rule">Unpaired<input data-open type="number" min="0" step="1" placeholder="auto" style="margin-top:3px;"></label>
                </div>
                <label>Around HOMO/LUMO<select data-n style="margin-top:3px;">${[2, 3, 5, 10].map(n => `<option value="${n}">± ${n}</option>`).join("")}<option value="999">all</option></select></label>
                <div data-info style="line-height:1.55;color:#444;"></div>
                <div style="margin-top:auto;font-size:11px;line-height:1.4;color:#888;">Qualitative method: trust shape, symmetry and order of the orbitals, not the absolute energies.</div>
            </div>
            <div data-out style="flex:1;min-width:0;display:flex;gap:12px;"></div>
        </div>`;
    document.body.appendChild(box);
    const root = box;
    const q = <T extends HTMLElement>(a: string) => root.querySelector(`[data-${a}]`) as T;
    const src = q<HTMLSelectElement>("src"), file = q<HTMLInputElement>("file"), charge = q<HTMLInputElement>("charge"),
        open = q<HTMLInputElement>("open"), range = q<HTMLSelectElement>("n"), info = q("info"), out = q("out");
    range.value = "3";
    q("x").onclick = closeEhtDialog;
    root.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") closeEhtDialog(); });

    // --- Quellen: Strukturen der Zeichnung, dazu geladene Dateien ---
    syncStructures();
    const sel = state.getSelectedAtomIds();
    for (const s of getLive()) {
        const r = getRecords().get(s.id);
        src.add(new Option(r?.name ? `${r.name} (${r.formula})` : r?.formula || s.id, s.id, false, s.atomIds.some(id => sel.has(id))));
    }
    const files = new Map<string, EhtGeometry>();
    let geometry: EhtGeometry | null = null, result: EhtResult | null = null;
    let run = 0;                                     // nur die neueste Rechnung zählt

    const message = (text: string, error = false) => {
        info.textContent = "";
        out.innerHTML = "";
        const d = document.createElement("div");
        d.style.cssText = `margin:auto;max-width:300px;text-align:center;line-height:1.5;color:${error ? "#b91c1c" : "#888"};`;
        d.textContent = text;
        out.appendChild(d);
    };

    async function load() {
        const id = src.value, my = ++run;
        geometry = result = null;
        if (!id) { message("Draw a structure or load an XYZ file."); return; }
        const xyz = files.get(id);
        try {
            if (xyz) { charge.value = "0"; open.value = ""; geometry = xyz; }
            else {
                const ids = new Set(getLive().find(s => s.id === id)?.atomIds ?? []);
                const atoms = state.getAtoms().filter(a => ids.has(a.id));
                const bonds = state.getBonds().filter(b => ids.has(b.id1) && ids.has(b.id2));
                const radicals = atoms.reduce((s, a) => s + radicalCount(a), 0);
                charge.value = String(atoms.reduce((s, a) => s + (a.charge ?? 0), 0));
                open.value = radicals ? String(radicals) : "";
                message("Building the 3D geometry…");
                const g = await geometryFromDrawing(atoms, bonds);
                if (my !== run) return;
                geometry = g;
            }
        } catch (e) { if (my === run) message((e as Error).message, true); return; }
        compute();
    }
    async function compute() {
        if (!geometry) return;
        const my = ++run;
        try {
            const res = await calculate({ atoms: geometry.atoms, charge: parseInt(charge.value) || 0, unpaired: open.value === "" ? null : parseInt(open.value) });
            if (my !== run) return;
            result = res;
            show();
        } catch (e) { if (my === run) { result = null; message((e as Error).message, true); } }
    }

    function show() {
        if (!result || !geometry) return;
        const res = result, { mos, homo, lumo } = res, n = parseInt(range.value);
        const level = (i: number, name: string) => `${name} <b>${ev(mos[i].energy)} eV</b>`;
        info.innerHTML = [level(homo, mos[homo].occ === 1 ? "SOMO" : "HOMO"), ...(lumo < 0 ? [] : [level(lumo, "LUMO"), `Gap <b>${ev(mos[lumo].energy - mos[homo].energy)} eV</b>`]),
            `${res.atoms.length} atoms, ${res.electrons} valence e⁻${res.unpaired ? `, ${res.unpaired} unpaired` : ""}`].join("<br>");
        const g = document.createElement("div");
        g.style.cssText = "color:#888;overflow:hidden;text-overflow:ellipsis;";
        g.textContent = "Geometry: " + geometry.source;
        info.appendChild(g);

        // Ausschnitt: n Orbitale unter dem HOMO und über dem LUMO; bei SOMOs zählt das unterste
        const first = Math.max(0, homo - Math.max(0, res.unpaired - 1) - n), last = Math.min(mos.length - 1, homo + 1 + n);
        const shown = Array.from({ length: last - first + 1 }, (_, k) => last - k);          // hohe Energie oben
        const name = (i: number) => `${mos[i].label}  ${ev(mos[i].energy)} eV`;
        const orbital = (i: number) => openLazyCubes?.(shown.map(k => ({ name: name(k), make: () => moCube(res, k) })), name(i));

        out.innerHTML = "";
        const rows = new Map<number, HTMLElement>(), bars = new Map<number, SVGElement>();
        const hover = (i: number, on: boolean) => {
            rows.get(i)!.style.background = on ? "#eef2ff" : "";
            bars.get(i)!.setAttribute("stroke-width", on ? "5" : "2.5");
        };
        const wire = (el: HTMLElement | SVGElement, i: number) => {
            el.style.cursor = "pointer";
            el.addEventListener("click", () => orbital(i));
            el.addEventListener("mouseenter", () => hover(i, true));
            el.addEventListener("mouseleave", () => hover(i, false));
        };
        out.appendChild(diagram(res, shown, bars, wire));

        const list = document.createElement("div");
        list.style.cssText = "flex:1;min-width:0;display:flex;flex-direction:column;";
        const head = document.createElement("div");
        head.style.cssText = COLS + "padding:0 8px 5px;font-size:11px;color:#888;border-bottom:1px solid #e5e7eb;";
        head.innerHTML = `<span>Orbital</span><span style="text-align:right;">E / eV</span><span>e⁻</span><span>Type</span><span>Atoms, share in %</span>`;
        const body = document.createElement("div");
        body.style.cssText = "flex:1;overflow-y:auto;";
        for (const i of shown) {
            const m = mos[i], row = document.createElement("div");
            row.style.cssText = COLS + "padding:5px 8px;border-radius:6px;" + (i === lumo ? "margin-bottom:7px;" : "") + (m.occ ? "" : "color:#6b7280;");
            row.title = "Show this orbital";
            for (const [t, css] of [[m.label, i === homo || i === lumo ? "font-weight:700;" : ""], [ev(m.energy), "text-align:right;font-variant-numeric:tabular-nums;"],
                [["", "↑", "↑↓"][m.occ], `color:${m.occ === 1 ? SINGLE : OCC};letter-spacing:-1px;`], [m.type, ""],
                [m.parts.map(p => `${res.atoms[p.atom].el}${p.atom + 1} ${Math.round(p.share * 100)}`).join(" · "), "font-size:11.5px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"]]) {
                const s = document.createElement("span");
                s.textContent = t; s.style.cssText = css;
                row.appendChild(s);
            }
            rows.set(i, row); wire(row, i);
            body.appendChild(row);
        }
        const foot = document.createElement("div");
        foot.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:10px;color:#888;font-size:11.5px;";
        foot.innerHTML = "<span>Click an orbital to see its shape.</span>";
        const all = document.createElement("button");
        all.className = "btn-primary"; all.style.cssText = "width:auto;padding:7px 14px;margin:0;"; all.textContent = "Show orbitals";
        all.onclick = () => orbital(homo);
        foot.appendChild(all);
        list.append(head, body, foot);
        out.appendChild(list);
        body.scrollTop = Math.max(0, (rows.get(homo)?.offsetTop ?? 0) - body.offsetTop - body.clientHeight / 2);
    }

    q("xyz").onclick = () => file.click();
    file.onchange = async () => {
        const f = file.files?.[0];
        file.value = "";
        if (!f) return;
        try { files.set("file:" + f.name, geometryFromXyz(await f.text(), f.name)); }
        catch (e) { run++; geometry = result = null; message((e as Error).message, true); return; }
        if (![...src.options].some(o => o.value === "file:" + f.name)) src.add(new Option(f.name, "file:" + f.name));
        src.value = "file:" + f.name;
        load();
    };
    src.onchange = load;
    charge.oninput = open.oninput = () => { if (charge.value !== "") compute(); };
    range.onchange = show;
    drag(root, root.querySelector("h3")!);
    load();
}

// Niveauschema: Energieachse, ein Strich je MO, (fast) gleiche Energien nebeneinander
function diagram(res: EhtResult, shown: number[], bars: Map<number, SVGElement>, wire: (el: SVGElement, i: number) => void): SVGElement {
    const W = 128, H = 390, L = 34, top = 14, bottom = H - 14;
    const E = shown.map(i => res.mos[i].energy), hi = Math.max(...E), lo = Math.min(...E), span = Math.max(hi - lo, 1);
    const y = (e: number) => top + (hi - e) / span * (bottom - top);
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.style.cssText = `width:${W}px;height:100%;flex-shrink:0;`;
    const add = (tag: string, a: Record<string, string | number>, text = "") => {
        const el = document.createElementNS(SVG, tag);
        for (const [k, v] of Object.entries(a)) el.setAttribute(k, String(v));
        el.textContent = text;
        svg.appendChild(el);
        return el;
    };
    const step = [0.5, 1, 2, 5, 10, 20].find(s => span / s <= 9) ?? 50;
    add("line", { x1: L, x2: L, y1: top - 8, y2: bottom + 8, stroke: "#d1d5db" });
    for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) {
        add("line", { x1: L - 4, x2: L, y1: y(t), y2: y(t), stroke: "#d1d5db" });
        add("text", { x: L - 6, y: y(t) + 3.5, "text-anchor": "end", "font-size": 10, fill: "#888" }, String(+t.toFixed(1)).replace("-", "−"));
    }
    for (let k = 0; k < shown.length;) {
        let e = k + 1;
        while (e < shown.length && y(E[e]) - y(E[k]) < 3) e++;             // liegen sonst übereinander
        const slot = (W - L - 14) / (e - k), gap = e - k > 1 ? 4 : 0;
        for (let j = k; j < e; j++) {
            const i = shown[j], occ = res.mos[i].occ, x = L + 10 + slot * (e - 1 - j);
            const pos = { x1: x, x2: x + slot - gap, y1: y(E[j]), y2: y(E[j]) };
            bars.set(i, add("line", { ...pos, stroke: occ === 2 ? OCC : occ ? SINGLE : EMPTY, "stroke-width": 2.5 }));
            const hit = add("line", { ...pos, stroke: "transparent", "stroke-width": 9 });    // größere Klickfläche
            const tip = document.createElementNS(SVG, "title");
            tip.textContent = `${res.mos[i].label}  ${ev(E[j])} eV`;
            hit.appendChild(tip);
            wire(hit, i);
        }
        k = e;
    }
    return svg;
}

function drag(el: HTMLElement, handle: HTMLElement) {
    handle.style.cursor = "move";
    handle.addEventListener("pointerdown", e => {
        if ((e.target as HTMLElement).tagName === "BUTTON") return;
        const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
        el.style.transform = "none"; el.style.left = r.left + "px"; el.style.top = r.top + "px";
        const move = (m: PointerEvent) => {
            el.style.left = Math.max(100 - r.width, Math.min(m.clientX - dx, window.innerWidth - 100)) + "px";
            el.style.top = Math.max(0, Math.min(m.clientY - dy, window.innerHeight - 40)) + "px";
        };
        handle.setPointerCapture(e.pointerId);
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", () => handle.removeEventListener("pointermove", move), { once: true });
    });
}
