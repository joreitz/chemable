// src/ui/name-overlay.ts
// Anzeige im Editor (nicht im Export): IUPAC-Name hell und zentriert unter jedem Molekül,
// auf Wunsch R/S an Stereozentren und E/Z an Doppelbindungen. Beides im View-Menü schaltbar.
import * as path from "path";
import { state } from "../state";
import { Atom, Bond } from "../types";
import { getLive, getRecords, showNames, LiveStructure } from "../chemistry/structures";
import { nameStructure, NameResult, setResidueLookup } from "../chemistry/iupac";
import { getResidues, onResiduesChanged } from "../chemistry/residues";

const KEY = "chemable-view-names";
const view = (() => {
    try { return { iupac: true, stereo: false, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; }
    catch { return { iupac: true, stereo: false }; }
})();
export const namesVisible = () => view.iupac as boolean;
export const stereoVisible = () => view.stereo as boolean;
export function setNamesVisible(v: boolean) { view.iupac = v; save(); }
export function setStereoVisible(v: boolean) { view.stereo = v; save(); }
function save() { try { localStorage.setItem(KEY, JSON.stringify(view)); } catch { /* ignore */ } }

const residueList = () => getResidues().filter(r => !r.ligand).map(r => ({ names: r.names, atoms: r.atoms, bonds: r.bonds }));
setResidueLookup(name => {
    const r = getResidues().find(x => !x.ligand && x.names.includes(name));
    return r ? { atoms: r.atoms, bonds: r.bonds } : null;
});

// --- Benennung im Worker: je Struktur höchstens eine Anfrage, beim Zeichnen zählt nur der neueste Stand ---
interface Job { id: string; sig: string; atoms: Atom[]; bonds: Bond[] }
const cache = new Map<string, { sig: string; res: NameResult }>();
const wanted = new Map<string, Job>();
let busy: Job | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let worker: Worker | null = null;
let workerFailed = false;
let timeoutMs = 3000;
let rerender: () => void = () => {};
export function setNameRerender(fn: () => void) { rerender = fn; }
export function setNameTimeout(ms: number) { timeoutMs = ms; }        // für Tests

const PENDING: NameResult = { name: null, reason: "pending", centers: [], bonds: [] };

function ensureWorker(): boolean {
    if (worker) return true;
    if (workerFailed || typeof Worker === "undefined") return false;
    try {
        worker = new Worker(path.join(__dirname, "..", "chemistry", "iupac", "worker.js"));
        worker.onmessage = e => onResult(e.data);
        worker.onerror = () => { workerFailed = true; worker?.terminate(); worker = null; if (busy) { wanted.set(busy.id, busy); busy = null; } if (timer) clearTimeout(timer); pump(); };
        worker.postMessage({ type: "residues", list: residueList() });
        return true;
    } catch { workerFailed = true; return false; }
}
onResiduesChanged(() => { worker?.postMessage({ type: "residues", list: residueList() }); cache.clear(); rerender(); });

function pump() {
    if (busy || !wanted.size) return;
    if (!ensureWorker()) {                    // kein Worker möglich: synchron wie früher
        for (const j of wanted.values()) {
            let res: NameResult;
            try { res = nameStructure(j.atoms, j.bonds); } catch (e) { res = { name: null, reason: String(e), centers: [], bonds: [] }; }
            cache.set(j.id, { sig: j.sig, res });
        }
        wanted.clear();
        return;
    }
    const job = wanted.values().next().value!;
    wanted.delete(job.id);
    busy = job;
    worker!.postMessage({ type: "name", ...job });
    timer = setTimeout(onTimeout, timeoutMs);
}
function onResult(d: { id: string; sig: string; res: NameResult }) {
    if (!busy || d.id !== busy.id || d.sig !== busy.sig) return;
    if (timer) clearTimeout(timer);
    timer = null; busy = null;
    cache.set(d.id, { sig: d.sig, res: d.res });
    rerender();
    pump();
}
// Wachhund: hängende Benennung abbrechen, Worker neu starten
function onTimeout() {
    timer = null;
    const j = busy!;
    busy = null;
    cache.set(j.id, { sig: j.sig, res: { name: null, reason: "took too long", centers: [], bonds: [] } });
    worker?.terminate(); worker = null;
    rerender();
    pump();
}

function parts(s: LiveStructure, byId: Map<number, Atom>, bondsOf: Map<number, Bond[]>): { atoms: Atom[]; bonds: Bond[] } {
    const atoms = s.atomIds.map(id => byId.get(id)!).filter(Boolean);
    const bonds: Bond[] = [];
    for (const id of s.atomIds) for (const b of bondsOf.get(id) ?? []) if (b.id1 === id) bonds.push(b);
    return { atoms, bonds };
}
function signature(atoms: Atom[], bonds: Bond[]): string {
    let sig = "";
    const x0 = atoms[0]?.x ?? 0, y0 = atoms[0]?.y ?? 0;     // relativ: Verschieben rechnet nicht neu
    for (const a of atoms) sig += `${a.id}:${a.element}:${a.customLabel ?? ""}:${a.charge ?? 0}:${a.radical ?? 0}:${Math.round(a.x - x0)},${Math.round(a.y - y0)};`;
    for (const b of bonds) sig += `${b.id1}-${b.id2}:${b.type};`;
    return sig;
}
function indexDrawing() {
    const byId = new Map(state.getAtoms().map(a => [a.id, a] as [number, Atom]));
    const bondsOf = new Map<number, Bond[]>();
    for (const b of state.getBonds()) {
        if (b.type === 4) continue;
        for (const id of [b.id1, b.id2]) { const l = bondsOf.get(id); if (l) l.push(b); else bondsOf.set(id, [b]); }
    }
    return { byId, bondsOf };
}

// Name der Struktur: zuletzt berechnetes Ergebnis (auch wenn gerade neu gerechnet wird)
function lookup(s: LiveStructure, idx: ReturnType<typeof indexDrawing>): NameResult {
    const { atoms, bonds } = parts(s, idx.byId, idx.bondsOf);
    // Bindungen nur innerhalb der Struktur (beide Enden enthalten)
    const ids = new Set(s.atomIds);
    const inner = bonds.filter(b => ids.has(b.id2));
    const sig = signature(atoms, inner);
    const c = cache.get(s.id);
    if (!c || c.sig !== sig) {
        if (!(busy && busy.id === s.id && busy.sig === sig)) wanted.set(s.id, { id: s.id, sig, atoms, bonds: inner });
        pump();
        const now = cache.get(s.id);                      // synchroner Weg kann schon fertig sein
        if (now && now.sig === sig) return now.res;
        return c?.res ?? PENDING;
    }
    return c.res;
}
export function nameOf(s: LiveStructure): NameResult { return lookup(s, indexDrawing()); }

const NAME_COLOR = "#8e98a8";
const STEREO_COLOR = "#7d8798";

// Zeilenumbruch zwischen Namensteilen: nach "-" vor einem Lokanten oder einer Klammer und an Leerzeichen,
// zuerst nur außerhalb von Klammern ("propan-2-yl" bleibt zusammen)
function breakPoints(text: string, maxDepth: number, commas: boolean): number[] {
    const out: number[] = [];
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        // Komplexnamen haben kaum Bindestriche: zwischen Liganden trennen ("dichlorido|bis(…)|palladium(II)"),
        // aber nie vor der Oxidations- oder Ladungszahl
        if ("([{".includes(c) && depth <= maxDepth && /[a-z)\]}]$/.test(text.slice(0, i)) && !/(?:bis|tris|kis)$/.test(text.slice(0, i))
            && !/^\((?:[IVX0]+|−?[IVX]+|\d+[+−])\)/.test(text.slice(i))) out.push(i);
        if ("([{".includes(c)) depth++;
        else if (")]}".includes(c)) { depth--; if (depth <= maxDepth && /[a-z]/.test(text[i + 1] ?? "")) out.push(i + 1); }
        else if (depth <= maxDepth) {
            if (c === " ") out.push(i + 1);
            else if (c === "-" && /[a-z)\]}']/.test(text[i - 1] ?? "") && /^(?:[\d([{Nμ]|bis|tris|tetrakis)/.test(text.slice(i + 1))) out.push(i + 1);
            else if (commas && c === "," && /\d/.test(text[i + 1] ?? "")) out.push(i + 1);
        }
    }
    return out.filter(p => text.length - p >= 9);
}
function wrapName(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
    if (ctx.measureText(text).width <= maxW) return [text];
    let lines: string[] = [text];
    for (const [depth, commas] of [[0, false], [1, false], [2, false], [3, false], [3, true]] as [number, boolean][]) {
        const bp = breakPoints(text, depth, commas);
        lines = [];
        let start = 0, last = -1;
        for (const p of [...bp, text.length]) {
            if (ctx.measureText(text.slice(start, p)).width > maxW && last > start) { lines.push(text.slice(start, last).trimEnd()); start = last; }
            last = p;
        }
        lines.push(text.slice(start).trimEnd());
        if (lines.every(l => ctx.measureText(l).width <= maxW * 1.15)) return lines;
    }
    return lines;
}

/** Unterkante dessen, was unter einer Struktur steht (Name und IUPAC-Name), in Weltkoordinaten.
 *  Das Fragment-Werkzeug stellt seine Schilder darunter, wenn über dem Molekül kein Platz ist. */
export function labelsBottom(s: LiveStructure, ctx: CanvasRenderingContext2D, fontSize: number, fontFamily: string): number {
    const named = showNames && !!getRecords().get(s.id)?.name.trim();
    let bottom = s.maxY + (named ? fontSize * 1.9 : 0);
    const res = cache.get(s.id)?.res;
    if (view.iupac && res?.name) {
        const size = fontSize * 0.6, prev = ctx.font;
        ctx.font = `${size}px ${fontFamily}`;
        const lines = wrapName(ctx, res.name, Math.max((s.maxX - s.minX) * 1.05, fontSize * 10));
        ctx.font = prev;
        bottom = Math.max(bottom, s.maxY + fontSize * (named ? 2.55 : 1.45) + (lines.length - 1) * size * 1.3 + size * 0.7);
    }
    return bottom;
}

export function drawNameOverlay(ctx: CanvasRenderingContext2D, o: { zoom: number; panX: number; panY: number; fontSize: number; fontFamily: string }) {
    const live = getLive();
    if (cache.size > live.length + 50) { const ids = new Set(live.map(s => s.id)); for (const k of cache.keys()) if (!ids.has(k)) cache.delete(k); }
    if (!live.length) return;
    const idx = indexDrawing();
    const results = live.map(s => lookup(s, idx));        // auch ausgeblendet: Kontextmenü braucht die Namen
    if (!view.iupac && !view.stereo) return;
    const records = getRecords();
    ctx.save();
    ctx.setTransform(o.zoom, 0, 0, o.zoom, o.panX, o.panY);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const fs = o.fontSize;
    const atomsById = new Map(state.getAtoms().map(a => [a.id, a]));
    live.forEach((s, si) => {
        const res = results[si];
        if (view.iupac && res.name) {
            const size = fs * 0.6;
            ctx.font = `${size}px ${o.fontFamily}`;
            ctx.fillStyle = NAME_COLOR;
            const width = s.maxX - s.minX;
            const lines = wrapName(ctx, res.name, Math.max(width * 1.05, fs * 10));
            const userName = showNames && records.get(s.id)?.name.trim();
            let y = s.maxY + fs * (userName ? 2.55 : 1.45);
            const cx = (s.minX + s.maxX) / 2;
            for (const l of lines) { ctx.fillText(l, cx, y); y += size * 1.3; }
        }
        if (view.stereo && (res.centers.length || res.bonds.length)) {
            ctx.font = `italic ${fs * 0.5}px ${o.fontFamily}`;
            ctx.fillStyle = STEREO_COLOR;
            for (const c of res.centers) {
                const a = atomsById.get(c.atomId);
                if (!a) continue;
                // in die größte freie Winkellücke zwischen den Bindungen
                const angs: number[] = [];
                for (const b of idx.bondsOf.get(a.id) ?? []) {
                    const other = b.id1 === a.id ? b.id2 : b.id2 === a.id ? b.id1 : null;
                    const n = other !== null ? atomsById.get(other) : undefined;
                    if (n) angs.push(Math.atan2(n.y - a.y, n.x - a.x));
                }
                angs.sort((p, q) => p - q);
                const r = fs * 0.8;
                // Lücken bewerten: Größe, abzüglich Gedränge am Zielpunkt (Ringinneres, Nachbargruppen)
                const crowd = (d: number) => {
                    const px = a.x + Math.cos(d) * r, py = a.y + Math.sin(d) * r;
                    let c = 0;
                    for (const id of s.atomIds) {
                        if (id === a.id) continue;
                        const n = atomsById.get(id);
                        if (n) c += Math.max(0, fs * 2.2 - Math.hypot(n.x - px, n.y - py));
                    }
                    return c / fs;
                };
                let dir = -Math.PI / 2;
                if (angs.length === 1) dir = angs[0] + Math.PI;
                else if (angs.length > 1) {
                    let best = -Infinity;
                    angs.forEach((t, i) => {
                        const next = i === angs.length - 1 ? angs[0] + 2 * Math.PI : angs[i + 1];
                        const d = t + (next - t) / 2, score = (next - t) - 0.15 * crowd(d);
                        if (score > best) { best = score; dir = d; }
                    });
                }
                ctx.fillText(`(${c.label})`, a.x + Math.cos(dir) * r, a.y + Math.sin(dir) * r);
            }
            for (const e of res.bonds) {
                const a = atomsById.get(e.bond.id1), b = atomsById.get(e.bond.id2);
                if (!a || !b) continue;
                const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                let nx = -(b.y - a.y), ny = b.x - a.x;
                const l = Math.hypot(nx, ny) || 1;
                nx /= l; ny /= l;
                // auf die Seite weg von der Strukturmitte
                const cx = (s.minX + s.maxX) / 2, cy = (s.minY + s.maxY) / 2;
                if ((mx - cx) * nx + (my - cy) * ny < 0) { nx = -nx; ny = -ny; }
                ctx.fillText(`(${e.label})`, mx + nx * fs * 0.7, my + ny * fs * 0.7);
            }
        }
    });
    ctx.restore();
}
