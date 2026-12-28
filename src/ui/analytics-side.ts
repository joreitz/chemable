// src/ui/analytics-side.ts
// Tab "Analytics" der Seitenleiste: alle benannten Verbindungen des Projekts mit dem Stand ihrer Messdaten.
// Klick öffnet die Analytik der Verbindung; unten Analytik-Übersicht und SI-Dokument.
import { project, projectCompounds, compoundKey, onProjectChanged } from "../io/project";
import { cachedData, onDataSaved } from "../analytics/store";
import { summaryOf } from "../analytics/overview";
import { openAnalytics } from "../analytics/analytics-panel";
import { openSiDocument } from "../analytics/si-document";
import { isSideTabVisible, onSideTabShown } from "./side-panel";

const css = (el: HTMLElement, s: string) => { el.style.cssText = s; return el; };

export function initAnalyticsSide() {
    const host = document.getElementById("analytics-side");
    if (!host) return;
    let filter = "";

    function draw() {
        if (!isSideTabVisible("analytics")) return;
        host!.innerHTML = "";
        if (!project.dir) {
            host!.appendChild(css(document.createElement("div"), "color:#666;line-height:1.45;padding:4px 2px;")).textContent =
                "Analytics are stored in the project folder. Open a folder (File → Open Folder…) to enter NMR, MS, Rf … per compound.";
            return;
        }
        const acts = css(document.createElement("div"), "display:flex;gap:6px;margin-bottom:8px;");
        const btn = (t: string, title: string, fn: () => void, primary = false) => {
            const b = css(document.createElement("button"), `flex:1;justify-content:center;padding:5px 6px;font-size:12px;border-radius:6px;border:1px solid ${primary ? "var(--primary)" : "#d1d5db"};background:${primary ? "var(--primary)" : "#fff"};color:${primary ? "#fff" : "#374151"};`);
            b.textContent = t; b.title = title; b.onclick = fn; return b;
        };
        acts.append(btn("Open analytics", "All compounds, methods and the overview table", () => openAnalytics(), true),
                    btn("SI document", "All compounds with data, laid out for the SI", () => openSiDocument()));
        host!.appendChild(acts);

        const search = css(document.createElement("input"), "width:100%;box-sizing:border-box;padding:5px 8px;font-size:12px;border:1px solid #d1d5db;border-radius:6px;margin-bottom:6px;") as HTMLInputElement;
        search.placeholder = "Filter compounds"; search.value = filter;
        search.oninput = () => { filter = search.value; drawList(); search.focus(); };
        host!.appendChild(search);
        const list = css(document.createElement("div"), "display:flex;flex-direction:column;gap:2px;");
        host!.appendChild(list);

        function drawList() {
            list.innerHTML = "";
            const data = new Map(cachedData().map(d => [compoundKey(d.compound), d] as [string, import("../analytics/model").CompoundData]));
            const f = filter.trim().toLowerCase();
            const comps = projectCompounds().filter(c => !f || c.name.toLowerCase().includes(f));
            if (!comps.length) {
                list.appendChild(css(document.createElement("div"), "color:#777;padding:6px 2px;")).textContent =
                    f ? "No match." : "No named structures yet. Name them in the Structures tab.";
                return;
            }
            for (const c of comps) {
                const s = summaryOf(data.get(c.key));
                const row = css(document.createElement("div"), "display:flex;align-items:baseline;gap:8px;padding:5px 6px;border-radius:6px;cursor:pointer;");
                row.onmouseenter = () => row.style.background = "rgba(79,70,229,0.07)";
                row.onmouseleave = () => row.style.background = "";
                row.onclick = () => openAnalytics(c.name);
                row.title = `Open the analytics of ${c.name}`;
                const nm = css(document.createElement("span"), "font-weight:600;font-size:12.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:45%;");
                nm.textContent = c.name;
                const st = css(document.createElement("span"), `font-size:11.5px;color:${s.label ? "#2a7a4f" : "#9ca3af"};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;text-align:right;`);
                st.textContent = s.label || "no data";
                if (s.measured) st.title = `${s.measured} measured, no values yet`;
                row.append(nm, st);
                list.appendChild(row);
            }
        }
        drawList();
    }

    onSideTabShown("analytics", draw);
    onProjectChanged(() => { if (isSideTabVisible("analytics") && !host.contains(document.activeElement)) draw(); });
    onDataSaved(() => setTimeout(draw, 0));
}
