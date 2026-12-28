// src/ui/side-panel.ts
// Rechte Seitenleiste mit Tabs: Files (Explorer), Structures (Namen, Formeln), Analytics (Messdaten je Verbindung).
// Ein- und ausblenden mit Strg+B oder View → Side panel; Lage und Tab bleiben gespeichert.
import { makeDockable } from "./dock";

export type SideTab = "files" | "structures" | "analytics";
const KEY = "chemable-side-panel";
const TABS: SideTab[] = ["files", "structures", "analytics"];

let st: { open: boolean; tab: SideTab } = (() => {
    try { return { open: true, tab: "structures" as SideTab, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; }
    catch { return { open: true, tab: "structures" as SideTab }; }
})();
const shown: Partial<Record<SideTab, (() => void)[]>> = {};
const visListeners: (() => void)[] = [];

const panel = () => document.getElementById("side-panel");
function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } }

function apply() {
    const p = panel(); if (!p) return;
    p.style.display = st.open ? "flex" : "none";
    p.querySelectorAll<HTMLElement>("#side-tabs [data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === st.tab));
    p.querySelectorAll<HTMLElement>(".side-body").forEach(b => b.style.display = b.dataset.tab === st.tab ? "flex" : "none");
    const v = document.getElementById("btn-side-toggle");
    if (v) v.innerHTML = `Side panel: ${st.open ? "On" : "Off"} <span class="menu-key">Ctrl+B</span>`;
    save();
    // Tabelle und Zeichenfläche richten sich nach der Leiste
    window.dispatchEvent(new Event("resize"));
    visListeners.forEach(fn => fn());
    if (st.open) shown[st.tab]?.forEach(fn => fn());
}

export const isSideTabVisible = (t: SideTab) => st.open && st.tab === t;
export function onSideTabShown(t: SideTab, fn: () => void) { (shown[t] ??= []).push(fn); }
export function onSidePanelChanged(fn: () => void) { visListeners.push(fn); }
export function showSideTab(t: SideTab) { st.open = true; st.tab = t; apply(); }
// Menüpunkt für einen Tab: offen und sichtbar → schließen, sonst dorthin
export function toggleSideTab(t: SideTab) { if (isSideTabVisible(t)) st.open = false; else { st.open = true; st.tab = t; } apply(); }
export function toggleSidePanel() { st.open = !st.open; apply(); }

export function initSidePanel() {
    const p = panel(); if (!p) return;
    p.querySelectorAll<HTMLElement>("#side-tabs [data-tab]").forEach(b => b.addEventListener("click", () => {
        const t = b.dataset.tab as SideTab;
        if (TABS.includes(t)) showSideTab(t);
    }));
    document.getElementById("side-close")?.addEventListener("click", () => { st.open = false; apply(); });
    document.getElementById("btn-side-toggle")?.addEventListener("click", toggleSidePanel);
    document.addEventListener("keydown", e => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") {
            const t = e.target as HTMLElement | null;
            if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
            e.preventDefault(); toggleSidePanel();
        }
    });
    const head = document.getElementById("side-tabs") ?? undefined;
    makeDockable(p, { key: "side-panel", handle: head, zones: ["right", "left"], scroll: false, initial: { mode: "right" } });
    apply();
}
