// src/ui/retro-suggest.ts
// Fenster zu "Suggest precursors": Routenliste rechts unten, dazu der Schnitt in der Zeichnung.
// Markiert wird die Bindung, die aufgetrennt wird, und welche Hälfte des Moleküls in welche Vorstufe wandert.
// Der Score ist eine Heuristik und sagt nichts über die Ausbeute; ob der Schritt sterisch und elektronisch
// wirklich geht, entscheidet der Nutzer.
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { Atom } from "../types";
import { suggestPrecursors, RetroResult, RetroRoute } from "../chemistry/retro-suggest";
import { generate2DModelPython } from "../chemistry/rdkit-3d";
import { fragFromMol } from "../io/scheme-builder";
import { getLive, syncStructures } from "../chemistry/structures";

const HALF = ["#4f46e5", "#0d9488"];      // die zwei Hälften des Ziels
const CUT = "#dc2626";

let box: HTMLDivElement | null = null;
let shown: RetroResult | null = null;
let pick = 0;
let rerender: () => void = () => {};
export function setRetroRerender(fn: () => void) { rerender = fn; }

export function closeRetroSuggest() {
    box?.remove();
    box = null; shown = null; pick = 0;
    rerender();
}

export async function openRetroSuggest() {
    closeRetroSuggest();
    const card = box = document.createElement("div");
    card.id = "retro-suggest";
    card.className = "modal";
    const side = document.getElementById("side-panel");
    const right = side && side.offsetWidth && getComputedStyle(side).display !== "none" ? side.offsetWidth + 26 : 18;
    card.style.cssText = `position:fixed;right:${right}px;bottom:18px;width:360px;max-height:64vh;z-index:1500;` +
        "padding:12px 14px;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;font-size:13px;overflow:hidden;";
    card.innerHTML = `<h3 style="display:flex;justify-content:space-between;align-items:center;margin:0 0 4px;">Precursors
        <button data-x style="background:none;border:none;font-size:18px;cursor:pointer;color:#666;padding:0 4px;" title="Close">×</button></h3>
        <div data-body style="overflow:auto;">Searching…</div>`;
    document.body.appendChild(card);
    (card.querySelector("[data-x]") as HTMLButtonElement).onclick = closeRetroSuggest;
    card.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") closeRetroSuggest(); });
    const body = card.querySelector("[data-body]") as HTMLDivElement;

    let res: RetroResult;
    try {
        res = await suggestPrecursors();
    } catch (err: any) {
        if (box === card) body.textContent = err.message || String(err);
        return;
    }
    if (box !== card) return;                       // inzwischen geschlossen
    shown = res; pick = 0;
    draw(body, res);
    rerender();
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Woraus sich der Score zusammensetzt, in Worten - damit die Zahl nachvollziehbar bleibt. */
function reasons(r: RetroRoute): string {
    const added = r.parts.reduce((n, p) => n + p.added, 0);
    return [
        `${r.names.length} name${r.names.length === 1 ? "" : "s"}`,
        r.balance >= 0.7 ? "even split" : "uneven split",
        added <= 4 ? "simple reagents" : "reagents need prep",
        r.unusual.join("/"),
    ].filter(Boolean).join(" · ");
}

function draw(body: HTMLDivElement, res: RetroResult) {
    const foot = `<div style="margin-top:8px;color:#8e98a8;font-size:11px;">${esc(res.target.label)} · ${res.scanned} patterns · ${res.ms} ms${res.partial ? " · stopped early" : ""}</div>`;
    if (!res.routes.length) {
        body.innerHTML = `<div>No named reaction in the database builds this structure from two pieces.</div>
            <div style="margin-top:6px;color:#8e98a8;font-size:11px;line-height:1.5;">Only routes that pass the check
            count: the same pattern run forwards has to give this structure back.</div>${foot}`;
        return;
    }
    body.innerHTML = res.routes.map((r, i) => {
        const more = r.names.length > 1 ? ` <span style="color:#8e98a8;font-weight:400;">+${r.names.length - 1}</span>` : "";
        return `<button data-r="${i}" class="tool-btn" style="display:block;width:100%;text-align:left;margin-bottom:4px;
            padding:6px 8px;border:1px solid ${i === pick ? HALF[0] : "transparent"};border-radius:7px;">
            <div style="display:flex;gap:8px;align-items:baseline;">
                <span style="font-weight:600;color:${HALF[0]};font-variant-numeric:tabular-nums;">${r.score}</span>
                <span style="font-weight:600;line-height:1.35;flex:1;">${esc(r.names[0])}${more}</span></div>
            <div style="font-size:11px;margin-top:3px;line-height:1.55;word-break:break-all;">
                ${r.parts.map((p, k) => `<span style="color:${HALF[k % 2]};">${esc(p.smiles)}</span>`).join(`<span style="color:#8e98a8;"> + </span>`)}</div>
            <div style="color:#8e98a8;font-size:11px;margin-top:3px;">${esc(reasons(r))}</div></button>`;
    }).join("")
        + (res.more ? `<div style="color:#8e98a8;font-size:11px;">and ${res.more} more</div>` : "")
        + `<button data-ins class="tool-btn" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:7px;">Insert precursors</button>`
        + foot;
    body.querySelectorAll<HTMLButtonElement>("[data-r]").forEach(b => {
        b.onclick = () => { pick = Number(b.dataset.r); draw(body, res); rerender(); };
    });
    const ins = body.querySelector("[data-ins]") as HTMLButtonElement;
    ins.onclick = () => insert(ins, res.routes[pick], res.target.id);
}

/** Die Vorstufen der gewählten Route links vom Ziel in die Zeichnung setzen, mit Pfeil darauf. */
async function insert(btn: HTMLButtonElement, route: RetroRoute, targetId: string) {
    const was = btn.textContent;
    btn.disabled = true; btn.textContent = "Drawing…";
    try {
        syncStructures();
        const tgt = getLive().find(s => s.id === targetId);
        if (!tgt) throw new Error("The target structure is gone.");
        const bl = uiState.currentBondLength, fsz = uiState.currentFontSize;
        const mols = await Promise.all(route.parts.map(p => generate2DModelPython(p.smiles)));
        const frags = mols.map(m => fragFromMol(m, bl, fsz));

        // Nebeneinander, mit "+" dazwischen, rechter Rand links vom Pfeil vor dem Ziel
        const gap = bl * 1.6, arrow = Math.max(110, bl * 3);
        const widths = frags.map(f => f.maxX - f.minX);
        const total = widths.reduce((a, b) => a + b, 0) + gap * (frags.length - 1);
        const cy = (tgt.minY + tgt.maxY) / 2;
        let x = tgt.minX - 25 - arrow - 25 - total;
        const atoms: Atom[] = [], plus: Atom[] = [];
        frags.forEach((f, i) => {
            const dx = x - f.minX, dy = cy - (f.minY + f.maxY) / 2;
            for (const a of f.atoms) { a.x += dx; a.y += dy; }
            atoms.push(...f.atoms);
            x += widths[i];
            if (i < frags.length - 1) {
                plus.push({ id: state.getNextId(), element: "TEXT", customLabel: "+", x: x + gap / 2, y: cy });
                x += gap;
            }
        });

        state.saveState();
        state.setAtoms([...state.getAtoms(), ...atoms, ...plus]);
        state.setBonds([...state.getBonds(), ...frags.flatMap(f => f.bonds)]);
        state.addGraphic({ id: state.getNextId(), kind: "arrow", x1: x + 25, y1: cy, x2: tgt.minX - 25, y2: cy,
                           bow: 0, color: uiState.globalColor, lineWidth: uiState.globalLineWidth });
        state.selectAtoms(atoms.map(a => a.id));

        // Die Vorstufen stehen links vom Ziel und damit leicht außerhalb des Bildes - dann sieht es aus, als wäre
        // nichts passiert. Also so weit nachschieben, dass sie im Bild stehen.
        const left = Math.min(...atoms.map(a => a.x)) * uiState.zoom + uiState.panX;
        if (left < 40) uiState.panX += 40 - left;
        closeRetroSuggest();
    } catch (err: any) {
        btn.textContent = err.message || String(err);
        window.setTimeout(() => { btn.disabled = false; btn.textContent = was; }, 2600);
        return;
    }
    rerender();
}

// --- Markierung in der Zeichnung ---
export function drawRetroOverlay(ctx: CanvasRenderingContext2D,
                                 o: { zoom: number; panX: number; panY: number; fontSize: number }) {
    const route: RetroRoute | undefined = shown?.routes[pick];
    if (!route) return;
    const byId = new Map(state.getAtoms().map(a => [a.id, a] as const));

    ctx.save();
    ctx.setTransform(o.zoom, 0, 0, o.zoom, o.panX, o.panY);
    ctx.lineCap = "round";

    // Welche Hälfte wandert in welche Vorstufe
    route.parts.forEach((p, k) => {
        ctx.fillStyle = HALF[k % 2] + "22";
        for (const id of p.atoms) {
            const a = byId.get(id);
            if (!a) continue;
            ctx.beginPath();
            ctx.arc(a.x, a.y, o.fontSize * 0.52, 0, Math.PI * 2);
            ctx.fill();
        }
    });

    // Der Schnitt: gestrichelt auf der Bindung, dazu der Querstrich des Retrosynthese-Schnitts
    ctx.strokeStyle = CUT;
    ctx.lineWidth = Math.max(1.6, o.fontSize * 0.11);
    for (const c of route.cut) {
        const p = byId.get(c.a), q = byId.get(c.b);
        if (!p || !q) continue;
        ctx.setLineDash([o.fontSize * 0.22, o.fontSize * 0.22]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
        ctx.stroke();
        const dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy) || 1, r = o.fontSize * 0.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo((p.x + q.x) / 2 - (-dy / L) * r, (p.y + q.y) / 2 - (dx / L) * r);
        ctx.lineTo((p.x + q.x) / 2 + (-dy / L) * r, (p.y + q.y) / 2 + (dx / L) * r);
        ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
}

// Atome, die es nicht mehr gibt (Rückgängig, Löschen): Markierung fallen lassen
export function pruneRetroSuggest(atoms: Atom[]) {
    if (!shown) return;
    const live = new Set(atoms.map(a => a.id));
    if (shown.routes.some(r => r.cut.some(c => !live.has(c.a) || !live.has(c.b)))) closeRetroSuggest();
}
