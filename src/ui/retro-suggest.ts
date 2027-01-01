// src/ui/retro-suggest.ts
// Fenster zu "Suggest precursors": Vorschlagsliste rechts unten, dazu die Markierung in der Zeichnung.
// Zwei Gruppen: Schnitte (zwei Bausteine werden verknüpft) und Umwandlungen (eine Vorstufe, eine funktionelle
// Gruppe ändert sich). Markiert wird bei einem Schnitt die Bindung, die aufgetrennt wird, und welche Hälfte in
// welche Vorstufe wandert; bei einer Umwandlung das Reaktionszentrum.
// Unten steht, was beim Einfügen entsteht: Name je Vorstufe (gleicher Name = gleiche Verbindung, wie überall im
// Projekt) und der Text am Pfeil. Beides lässt sich ändern, einzelne Bausteine lassen sich auch allein einfügen.
// Der Score ist eine Heuristik und sagt nichts über die Ausbeute; ob der Schritt sterisch und elektronisch
// wirklich geht, entscheidet der Nutzer.
import { ipcRenderer } from "electron";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { Atom } from "../types";
import { ownReactionFile } from "../chemistry/named-reaction";
import { suggestPrecursors, RetroResult, RetroRoute } from "../chemistry/retro-suggest";
import { generate2DModelPython, moleculeInfo } from "../chemistry/rdkit-3d";
import { fragFromMol } from "../io/scheme-builder";
import { getLive, getRecords, syncStructures, renameStructure } from "../chemistry/structures";
import { projectCompounds, compoundKey } from "../io/project";
import { sameCompoundName } from "../chemistry/compound-match";
import { knownNameFor, pubchemNameFor } from "../io/compound-lookup";
import { conditionsFor } from "../chemistry/reaction-conditions";
import { listTemplates, templateLines } from "./reaction-templates";

const HALF = ["#4f46e5", "#0d9488"];      // die zwei Hälften des Ziels
const CUT = "#dc2626";

let box: HTMLDivElement | null = null;
let shown: RetroResult | null = null;
let pick = 0;
let rerender: () => void = () => {};
export function setRetroRerender(fn: () => void) { rerender = fn; }

// Was beim Einfügen entsteht, je Vorschlag: Namen der Vorstufen (und des Ziels) und der Text am Pfeil.
interface Plan { names: string[]; target: string; top: string; bottom: string; from: string; ready: boolean }
let plans = new Map<number, Plan>();

export function closeRetroSuggest() {
    box?.remove();
    box = null; shown = null; pick = 0; plans = new Map();
    rerender();
}

const routes = () => shown ? [...shown.routes, ...shown.transforms] : [];
const current = () => routes()[pick];

export async function openRetroSuggest() {
    closeRetroSuggest();
    const card = box = document.createElement("div");
    card.id = "retro-suggest";
    card.className = "modal";
    const side = document.getElementById("side-panel");
    const right = side && side.offsetWidth && getComputedStyle(side).display !== "none" ? side.offsetWidth + 26 : 18;
    card.style.cssText = `position:fixed;right:${right}px;bottom:18px;width:390px;max-height:72vh;z-index:1500;` +
        "padding:12px 14px;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;font-size:13px;overflow:hidden;";
    // Die Liste scrollt, der Teil zum Einfügen bleibt unten stehen - sonst sieht man den Knopf nie
    card.innerHTML = `<h3 style="display:flex;justify-content:space-between;align-items:center;margin:0 0 4px;">Precursors
        <button data-x style="background:none;border:none;font-size:18px;cursor:pointer;color:#666;padding:0 4px;" title="Close">×</button></h3>
        <div data-body style="overflow:auto;flex:1 1 auto;min-height:0;">Searching…</div>
        <div data-fixed style="flex:none;"></div>`;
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
    void preparePlan(body, pick);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Woraus sich der Score zusammensetzt, in Worten - damit die Zahl nachvollziehbar bleibt. */
function reasons(r: RetroRoute): string {
    const added = r.parts.reduce((n, p) => n + p.added, 0);
    const names = `${r.names.length} name${r.names.length === 1 ? "" : "s"}`;
    if (r.kind === "fgi") {
        return [names, r.sites > 1 ? `${r.sites} places` : "", added ? "adds a group" : "same size",
                r.own ? "your reaction" : "", r.unusual.join("/")].filter(Boolean).join(" · ");
    }
    return [names, r.balance >= 0.7 ? "even split" : "uneven split",
            added <= 4 ? "simple reagents" : "reagents need prep",
            r.own ? "your reaction" : "", r.unusual.join("/")].filter(Boolean).join(" · ");
}

/** Namen der Vorstufen vorschlagen und den Text am Pfeil holen - beides, bevor der Nutzer auf Einfügen drückt. */
async function preparePlan(body: HTMLDivElement, idx: number) {
    const r = routes()[idx];
    if (!r || plans.get(idx)?.ready) return;
    const card = box;
    let own: { name: string; top: string; bottom: string }[] = [];
    try { own = listTemplates().map(t => { const [top, bottom] = templateLines(t); return { name: t.name, top, bottom }; }); }
    catch { /* ohne Vorlagenordner nur die Liste */ }
    const cond = conditionsFor(r.names, own);
    const plan: Plan = plans.get(idx) ?? { names: r.parts.map(() => ""), target: "", top: "", bottom: "", from: "", ready: false };
    plan.top ||= cond.top;
    plan.bottom ||= cond.bottom;
    plan.from ||= cond.from === "template" ? "from your reaction template" : cond.from === "list" ? "typical conditions" : "";
    plan.target ||= getRecords().get(shown?.target.id ?? "")?.name.trim() ?? "";
    plans.set(idx, plan);
    if (box === card) drawPlan(body);

    // Gleiche Verbindung im Projekt? Sonst aus der Datenbank, sonst der gängige Name von PubChem, sonst eine Nummer
    const compounds = projectCompounds();
    const used = new Set([...compounds.map(c => c.key), ...[...getRecords().values()].map(q => compoundKey(q.name))]);
    for (let i = 0; i < r.parts.length; i++) {
        if (plan.names[i]) continue;
        const smi = r.parts[i].smiles;
        let name = "", same = "";
        try {
            const info = await moleculeInfo(smi);
            same = (await sameCompoundName(smi, info.formula, compounds)) ?? "";
        } catch { /* ohne Engine bleibt es beim Nachschlagen */ }
        // Dieselbe Struktur gibt es im Projekt schon: genau deren Name, auch wenn er damit "vergeben" ist
        name = same || (await knownNameFor(smi)) || (await pubchemNameFor(smi)) || "";
        if (!same && (!name || used.has(compoundKey(name)))) {
            let k = 1;
            while (used.has(compoundKey(String(k)))) k++;
            name = String(k);
        }
        used.add(compoundKey(name));
        if (box !== card) return;
        if (!plan.names[i]) { plan.names[i] = name; drawPlan(body); }
    }
    plan.ready = true;
}

function draw(body: HTMLDivElement, res: RetroResult) {
    if (pick >= res.routes.length + res.transforms.length) pick = 0;
    const fixed = box?.querySelector("[data-fixed]") as HTMLDivElement | null;
    const warn = res.warning
        ? `<div style="margin:0 0 6px;padding:4px 7px;background:#fff6e5;border-radius:6px;color:#8a5a00;font-size:11px;line-height:1.5;">${esc(res.warning)}</div>`
        : "";
    const foot = `<div style="margin-top:8px;color:#8e98a8;font-size:11px;">${esc(res.target.label)} · ${res.scanned} patterns · ${res.ms} ms${res.partial ? " · stopped early" : ""} ·
        <a data-own style="color:#6b7cd8;cursor:pointer;" title="Your own named reactions (named-reactions.yaml in the Chemable folder): they count here and in Name reaction">your reactions</a></div>`;
    const wireFoot = () => {
        const a = fixed?.querySelector("[data-own]") as HTMLElement | null;
        if (a) a.onclick = () => { const f = ownReactionFile(); if (f) ipcRenderer.invoke("open-path", f); };
    };
    if (!res.routes.length && !res.transforms.length) {
        body.innerHTML = warn + `<div>No named reaction in the database builds this structure.</div>
            <div style="margin-top:6px;color:#8e98a8;font-size:11px;line-height:1.5;">Only routes that pass the check
            count: the same pattern run forwards has to give this structure back.</div>`;
        if (fixed) fixed.innerHTML = foot;
        wireFoot();
        return;
    }
    const item = (r: RetroRoute, i: number) => {
        const more = r.names.length > 1 ? ` <span style="color:#8e98a8;font-weight:400;">+${r.names.length - 1}</span>` : "";
        return `<button data-r="${i}" class="tool-btn" style="display:block;width:100%;text-align:left;margin-bottom:4px;
            padding:6px 8px;border:1px solid ${i === pick ? HALF[0] : "transparent"};border-radius:7px;">
            <div style="display:flex;gap:8px;align-items:baseline;">
                <span style="font-weight:600;color:${HALF[0]};font-variant-numeric:tabular-nums;">${r.score}</span>
                <span style="font-weight:600;line-height:1.35;flex:1;">${esc(r.names[0])}${more}</span></div>
            <div style="font-size:11px;margin-top:3px;line-height:1.55;word-break:break-all;">
                ${r.parts.map((p, k) => `<span style="color:${HALF[k % 2]};">${esc(p.smiles)}</span>`).join(`<span style="color:#8e98a8;"> + </span>`)}</div>
            <div style="color:#8e98a8;font-size:11px;margin-top:3px;">${esc(reasons(r))}</div></button>`;
    };
    const head = (t: string, tip: string) =>
        `<div title="${esc(tip)}" style="font-size:11px;font-weight:600;color:#6b7380;letter-spacing:.02em;margin:2px 0 4px;">${t}</div>`;
    let html = warn;
    if (res.routes.length) {
        html += head("DISCONNECTIONS", "Two building blocks are joined: the marked bond is the one that gets made")
            + res.routes.map((r, i) => item(r, i)).join("")
            + (res.more ? `<div style="color:#8e98a8;font-size:11px;margin-bottom:4px;">and ${res.more} more</div>` : "");
    }
    if (res.transforms.length) {
        html += head("TRANSFORMATIONS", "One precursor, no new bond to the skeleton: a functional group changes")
            + res.transforms.map((r, i) => item(r, res.routes.length + i)).join("")
            + (res.moreTransforms ? `<div style="color:#8e98a8;font-size:11px;">and ${res.moreTransforms} more</div>` : "");
    }
    body.innerHTML = html;
    if (fixed) fixed.innerHTML = `<div data-plan></div>` + foot;
    body.querySelectorAll<HTMLButtonElement>("[data-r]").forEach(b => {
        b.onclick = () => {
            pick = Number(b.dataset.r);
            draw(body, res); rerender();
            void preparePlan(body, pick);
        };
    });
    wireFoot();
    drawPlan(body);
}

/** Unten im Fenster: Namen der Vorstufen, Text am Pfeil, Einfügen. */
function drawPlan(_body: HTMLDivElement) {
    const host = box?.querySelector("[data-plan]") as HTMLDivElement | null;
    const r = current();
    if (!host || !r) return;
    const plan = plans.get(pick) ?? { names: r.parts.map(() => ""), target: "", top: "", bottom: "", from: "", ready: false };
    plans.set(pick, plan);
    // Nachgereichte Namen (PubChem) dürfen nicht das Feld neu bauen, in dem gerade jemand tippt
    if (host.dataset.pick === String(pick) && host.dataset.from === plan.from) {
        const ins = [...host.querySelectorAll<HTMLInputElement>("input")];
        const want = [...plan.names.slice(0, r.parts.length), plan.target, plan.top, plan.bottom];
        ins.forEach((inp, i) => { if (document.activeElement !== inp && want[i] != null) inp.value = want[i]; });
        return;
    }
    host.dataset.pick = String(pick);
    host.dataset.from = plan.from;
    host.innerHTML = `<div style="border-top:1px solid #e2e5ea;margin-top:6px;padding-top:7px;">
        <div style="color:#6b7380;font-size:11px;margin-bottom:5px;">Names are how Chemable links the same compound
            across drawings and tables. The arrow text is a suggestion – edit it before inserting.</div>
        <div data-rows style="display:flex;flex-direction:column;gap:4px;"></div>
        <div style="display:flex;gap:5px;margin-top:6px;" title="${esc(plan.from)}">
            <input data-top placeholder="over the arrow (reagents)" style="flex:1;min-width:0;font-size:11.5px;padding:3px 5px;border:1px solid #d5d8de;border-radius:5px;">
            <input data-bot placeholder="under it (solvent, T, t)" style="flex:1;min-width:0;font-size:11.5px;padding:3px 5px;border:1px solid #d5d8de;border-radius:5px;">
        </div>
        ${plan.from ? `<div style="color:#8e98a8;font-size:10.5px;margin-top:3px;">${esc(plan.from)} – check them</div>` : ""}
        <button data-ins class="tool-btn" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:7px;">Insert ${r.parts.length > 1 ? "precursors" : "precursor"} and arrow</button>
    </div>`;
    const rows = host.querySelector("[data-rows]") as HTMLDivElement;
    const row = (label: string, color: string, get: () => string, set: (v: string) => void, add?: () => void) => {
        const wrap = document.createElement("div");
        wrap.style.cssText = "display:flex;gap:5px;align-items:center;";
        wrap.innerHTML = `<span style="width:9px;height:9px;border-radius:50%;background:${color};flex:none;"></span>
            <span style="color:#6b7380;font-size:11px;width:62px;flex:none;">${label}</span>`;
        const inp = document.createElement("input");
        inp.value = get();
        inp.placeholder = "name or number";
        inp.style.cssText = "flex:1;min-width:0;font-size:11.5px;padding:3px 5px;border:1px solid #d5d8de;border-radius:5px;";
        inp.oninput = () => set(inp.value);
        wrap.appendChild(inp);
        if (add) {
            const b = document.createElement("button");
            b.className = "tool-btn";
            b.dataset.one = "1";
            b.textContent = "+";
            b.title = "Draw only this fragment, without an arrow";
            b.style.cssText = "flex:none;width:auto;padding:1px 7px;border-radius:5px;";
            b.onclick = () => add();
            wrap.appendChild(b);
        }
        rows.appendChild(wrap);
    };
    r.parts.forEach((p, i) => row(r.parts.length > 1 ? `piece ${i + 1}` : "precursor", HALF[i % 2],
        () => plan.names[i] ?? "", v => { plan.names[i] = v; }, () => void insert(host, r, i)));
    row("target", "#8e98a8", () => plan.target, v => { plan.target = v; });
    const top = host.querySelector("[data-top]") as HTMLInputElement;
    const bot = host.querySelector("[data-bot]") as HTMLInputElement;
    top.value = plan.top; top.oninput = () => { plan.top = top.value; };
    bot.value = plan.bottom; bot.oninput = () => { plan.bottom = bot.value; };
    (host.querySelector("[data-ins]") as HTMLButtonElement).onclick = () => void insert(host, r);
}

/** Einen Namen an die Struktur hängen, zu der diese Atome gehören. */
function nameFragment(atomIds: number[], name: string) {
    if (!name.trim() || !atomIds.length) return;
    const s = getLive().find(q => q.atomIds.includes(atomIds[0]));
    if (s) renameStructure(s.id, name.trim());
}

/** Die Vorstufen der gewählten Route links vom Ziel in die Zeichnung setzen, mit Pfeil darauf.
 *  only = nur dieses Stück einfügen (ohne Pfeil). */
async function insert(host: HTMLElement, route: RetroRoute, only?: number) {
    const btn = (only == null ? host.querySelector("[data-ins]") : host.querySelectorAll("[data-one]")[only]) as HTMLButtonElement | null;
    const was = btn?.textContent ?? "";
    if (btn) { btn.disabled = true; btn.textContent = only == null ? "Drawing…" : "…"; }
    const plan = plans.get(pick)!;
    try {
        syncStructures();
        const tgt = getLive().find(s => s.id === shown?.target.id);
        if (!tgt) throw new Error("The target structure is gone.");
        const bl = uiState.currentBondLength, fsz = uiState.currentFontSize;
        const parts = only == null ? route.parts : [route.parts[only]];
        const mols = await Promise.all(parts.map(p => generate2DModelPython(p.smiles)));
        const frags = mols.map(m => fragFromMol(m, bl, fsz));

        // Nebeneinander, mit "+" dazwischen, rechter Rand links vom Pfeil vor dem Ziel
        const gap = bl * 1.6, arrow = Math.max(110, bl * 3);
        const widths = frags.map(f => f.maxX - f.minX);
        const total = widths.reduce((a, b) => a + b, 0) + gap * (frags.length - 1);
        const cy = (tgt.minY + tgt.maxY) / 2;
        let x = tgt.minX - 25 - arrow - 25 - total;
        const atoms: Atom[] = [], plus: Atom[] = [], label: Atom[] = [], groups: number[][] = [];
        frags.forEach((f, i) => {
            const dx = x - f.minX, dy = cy - (f.minY + f.maxY) / 2;
            for (const a of f.atoms) { a.x += dx; a.y += dy; }
            atoms.push(...f.atoms);
            groups.push(f.atoms.map(a => a.id));
            x += widths[i];
            if (i < frags.length - 1) {
                plus.push({ id: state.getNextId(), element: "TEXT", customLabel: "+", x: x + gap / 2, y: cy });
                x += gap;
            }
        });

        state.saveState();
        // Text am Pfeil: Reagenzien darüber, Lösungsmittel und Bedingungen darunter (wie bei Reaktionsvorlagen)
        if (only == null) {
            const x1 = x + 25, x2 = tgt.minX - 25, cx = (x1 + x2) / 2;
            if (plan.top.trim()) label.push({ id: state.getNextId(), element: "TEXT", customLabel: plan.top.trim(), x: cx, y: cy - fsz * 0.95 });
            if (plan.bottom.trim()) label.push({ id: state.getNextId(), element: "TEXT", customLabel: plan.bottom.trim(), x: cx, y: cy + fsz * 0.95 });
            state.setAtoms([...state.getAtoms(), ...atoms, ...plus, ...label]);
            state.setBonds([...state.getBonds(), ...frags.flatMap(f => f.bonds)]);
            state.addGraphic({ id: state.getNextId(), kind: "arrow", x1, y1: cy, x2, y2: cy,
                               bow: 0, color: uiState.globalColor, lineWidth: uiState.globalLineWidth });
        } else {
            state.setAtoms([...state.getAtoms(), ...atoms]);
            state.setBonds([...state.getBonds(), ...frags.flatMap(f => f.bonds)]);
        }
        state.selectAtoms(atoms.map(a => a.id));

        // Namen vergeben: gleicher Name = gleiche Verbindung (Tabellen und Analytik hängen daran)
        syncStructures();
        groups.forEach((ids, i) => nameFragment(ids, plan.names[only == null ? i : only] ?? ""));
        if (plan.target.trim() && plan.target.trim() !== getRecords().get(tgt.id)?.name.trim()) renameStructure(tgt.id, plan.target.trim());

        // Die Vorstufen stehen links vom Ziel und damit leicht außerhalb des Bildes - dann sieht es aus, als wäre
        // nichts passiert. Also so weit nachschieben, dass sie im Bild stehen, neben der Werkzeugleiste und mit
        // Platz für den Namen unter der Struktur.
        const margin = 100;
        const left = Math.min(...atoms.map(a => a.x)) * uiState.zoom + uiState.panX;
        if (left < margin) uiState.panX += margin - left;
        if (only == null) closeRetroSuggest();
        else if (btn) { btn.disabled = false; btn.textContent = was; }
    } catch (err: any) {
        if (btn) {
            btn.textContent = only == null ? (err.message || String(err)) : "!";
            btn.title = err.message || String(err);
            window.setTimeout(() => { btn.disabled = false; btn.textContent = was; }, 2600);
        }
        return;
    }
    rerender();
}

// --- Markierung in der Zeichnung ---
export function drawRetroOverlay(ctx: CanvasRenderingContext2D,
                                 o: { zoom: number; panX: number; panY: number; fontSize: number }) {
    const route = current();
    if (!route) return;
    const byId = new Map(state.getAtoms().map(a => [a.id, a] as const));

    ctx.save();
    ctx.setTransform(o.zoom, 0, 0, o.zoom, o.panX, o.panY);
    ctx.lineCap = "round";

    const spot = (id: number, color: string) => {
        const a = byId.get(id);
        if (!a) return;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(a.x, a.y, o.fontSize * 0.52, 0, Math.PI * 2);
        ctx.fill();
    };
    if (route.kind === "fgi") {
        // Umwandlung: nur das Reaktionszentrum, der Rest des Moleküls bleibt, wie er ist
        for (const id of route.centre) spot(id, HALF[0] + "33");
    } else {
        // Welche Hälfte wandert in welche Vorstufe
        route.parts.forEach((p, k) => { for (const id of p.atoms) spot(id, HALF[k % 2] + "22"); });
    }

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
    const gone = (r: RetroRoute) => r.cut.some(c => !live.has(c.a) || !live.has(c.b))
        || r.centre.some(i => !live.has(i))
        || r.parts.some(p => p.atoms.some(i => !live.has(i)));
    if (routes().some(gone)) closeRetroSuggest();
}
