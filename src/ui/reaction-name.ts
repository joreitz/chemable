// src/ui/reaction-name.ts
// Fenster zu "Name reaction": Trefferliste rechts unten, dazu die Markierung in der Zeichnung.
// Markiert wird nur, was das Muster beansprucht (der Kern) und was sich ändert; alles andere ist Rest
// und bleibt blass. Die Entscheidung, ob der Schritt sterisch und elektronisch wirklich geht, bleibt beim Nutzer.
import { ipcRenderer } from "electron";
import { state } from "../state";
import { Atom } from "../types";
import { nameDrawnReaction, NameResult, NamedHit, Pair, ownReactionFile } from "../chemistry/named-reaction";

const CORE = "#4f46e5", FORMED = "#16a34a", BROKEN = "#dc2626";

let box: HTMLDivElement | null = null;
let shown: NameResult | null = null;
let pick = 0;
let rerender: () => void = () => {};
export function setReactionRerender(fn: () => void) { rerender = fn; }

export function closeReactionName() {
    box?.remove();
    box = null; shown = null; pick = 0;
    rerender();
}

export async function openReactionName() {
    closeReactionName();
    const card = box = document.createElement("div");
    card.id = "reaction-name";
    card.className = "modal";
    // rechts unten, aber neben der Seitenleiste statt darüber
    const side = document.getElementById("side-panel");
    const right = side && side.offsetWidth && getComputedStyle(side).display !== "none" ? side.offsetWidth + 26 : 18;
    card.style.cssText = `position:fixed;right:${right}px;bottom:18px;width:330px;max-height:60vh;z-index:1500;` +
        "padding:12px 14px;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;font-size:13px;overflow:hidden;";
    card.innerHTML = `<h3 style="display:flex;justify-content:space-between;align-items:center;margin:0 0 4px;">Reaction
        <button data-x style="background:none;border:none;font-size:18px;cursor:pointer;color:#666;padding:0 4px;" title="Close">×</button></h3>
        <div data-body style="overflow:auto;">Searching…</div>`;
    document.body.appendChild(card);
    (card.querySelector("[data-x]") as HTMLButtonElement).onclick = closeReactionName;
    card.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") closeReactionName(); });
    const body = card.querySelector("[data-body]") as HTMLDivElement;

    let res: NameResult;
    try {
        res = await nameDrawnReaction();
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

function draw(body: HTMLDivElement, res: NameResult) {
    const warn = res.warning
        ? `<div style="margin:0 0 6px;padding:4px 7px;background:#fff6e5;border-radius:6px;color:#8a5a00;font-size:11px;line-height:1.5;">${esc(res.warning)}</div>`
        : "";
    const foot = `<div style="margin-top:8px;color:#8e98a8;font-size:11px;">${res.scanned} patterns · ${res.ms} ms ·
        <a data-own style="color:#6b7cd8;cursor:pointer;" title="Your own named reactions (named-reactions.yaml in the Chemable folder): they count here and in Suggest precursors">your reactions</a></div>`;
    const wireFoot = () => {
        const a = body.querySelector("[data-own]") as HTMLElement | null;
        if (a) a.onclick = () => { const f = ownReactionFile(); if (f) ipcRenderer.invoke("open-path", f); };
    };
    if (!res.hits.length) {
        const { lost, gained } = res.changed;
        const diff = lost.length || gained.length
            ? `<div style="margin-top:6px;line-height:1.6;">${lost.length ? `Gone: ${esc(lost.join(", "))}<br>` : ""}${gained.length ? `New: ${esc(gained.join(", "))}` : ""}</div>`
            : "";
        body.innerHTML = warn + `<div>No named reaction in the database turns these educts into this product.</div>${diff}${foot}`;
        wireFoot();
        return;
    }
    body.innerHTML = warn + res.hits.map((h, i) => {
        const what = [`${h.used.length} educt${h.used.length === 1 ? "" : "s"}`,
                      h.formed.length ? `${h.formed.length} new bond${h.formed.length === 1 ? "" : "s"}` : "",
                      h.own ? "your reaction" : "",
                      h.stereo ? "" : "constitution only"].filter(Boolean).join(" · ");
        return `<button data-hit="${i}" class="tool-btn" style="display:block;width:100%;text-align:left;margin-bottom:4px;
            padding:6px 8px;border:1px solid ${i === pick ? CORE : "transparent"};border-radius:7px;">
            <div style="font-weight:600;line-height:1.35;">${esc(h.name)}</div>
            <div style="color:#8e98a8;font-size:11px;margin-top:2px;">${what}</div></button>`;
    }).join("") + (res.more ? `<div style="color:#8e98a8;font-size:11px;">and ${res.more} more</div>` : "") + foot;
    body.querySelectorAll<HTMLButtonElement>("[data-hit]").forEach(b => {
        b.onclick = () => { pick = Number(b.dataset.hit); draw(body, res); rerender(); };
    });
    wireFoot();
}

// --- Markierung in der Zeichnung ---
export function drawReactionNameOverlay(ctx: CanvasRenderingContext2D,
                                        o: { zoom: number; panX: number; panY: number; fontSize: number }) {
    const hit: NamedHit | undefined = shown?.hits[pick];
    if (!hit) return;
    const byId = new Map(state.getAtoms().map(a => [a.id, a] as const));
    const core = new Set<number>([...hit.product.atoms, ...hit.used.flatMap(u => u.atoms)]);

    ctx.save();
    ctx.setTransform(o.zoom, 0, 0, o.zoom, o.panX, o.panY);
    ctx.lineCap = "round";

    // Kern: weicher Fleck hinter dem Atom
    ctx.fillStyle = CORE + "26";
    for (const id of core) {
        const a = byId.get(id);
        if (!a) continue;
        ctx.beginPath();
        ctx.arc(a.x, a.y, o.fontSize * 0.52, 0, Math.PI * 2);
        ctx.fill();
    }

    const line = (p: Pair, color: string, dashed: boolean) => {
        const x = byId.get(p.a), y = byId.get(p.b);
        if (!x || !y) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.6, o.fontSize * 0.11);
        ctx.setLineDash(dashed ? [o.fontSize * 0.22, o.fontSize * 0.22] : []);
        ctx.beginPath();
        ctx.moveTo(x.x, x.y); ctx.lineTo(y.x, y.y);
        ctx.stroke();
    };
    for (const p of hit.formed) line(p, FORMED, false);
    for (const p of hit.order) line(p, FORMED, true);
    for (const b of hit.broken) for (const p of b.bonds) line(p, BROKEN, true);
    ctx.setLineDash([]);
    ctx.restore();
}

// Atome, die es nicht mehr gibt (Rückgängig, Löschen): Markierung fallen lassen
export function pruneReactionName(atoms: Atom[]) {
    if (!shown) return;
    const live = new Set(atoms.map(a => a.id));
    const gone = (p: Pair) => !live.has(p.a) || !live.has(p.b);
    if (shown.hits.some(h => h.formed.some(gone) || h.product.atoms.some(i => !live.has(i)))) closeReactionName();
}
