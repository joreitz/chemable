// src/ui/project-intro.ts
// Kurze Einführung beim Öffnen eines Projektordners (mit "Don't show again").
const KEY = "chemable-project-intro-hidden";

const STEPS: [string, string][] = [
    ["Files", "Open drawings, ChemDraw files and tables in the side panel (<b>Files</b>). <b>＋</b> new drawing, <b>▦</b> new table."],
    ["Names", "Name structures in the side panel (<b>Structures</b>). Same name = same compound, across all files."],
    ["Tables", "M comes from the drawing. Pick a reference (<b>Ref</b>), enter its amount, set equivalents."],
    ["Saving", "<b>Ctrl+S</b> saves the drawing. Tables save automatically."],
];

export function showProjectIntro(force = false) {
    if (!force && localStorage.getItem(KEY) === "1") return;
    document.getElementById("project-intro")?.remove();

    const back = document.createElement("div");
    back.id = "project-intro";
    back.style.cssText = "position:fixed;inset:0;background:rgba(20,24,32,0.25);z-index:1100;display:flex;align-items:center;justify-content:center;";
    const box = document.createElement("div");
    box.style.cssText = "display:block;width:440px;max-width:calc(100vw - 40px);padding:20px 22px 16px;background:#fff;border-radius:12px;" +
                        "box-shadow:0 12px 40px rgba(0,0,0,0.18);font-size:13px;line-height:1.45;color:#222;";
    box.innerHTML =
        `<div style="font-size:16px;font-weight:700;">Project folder</div>` +
        `<div style="color:#777;margin:2px 0 14px;">Files in this folder are linked by compound name.</div>` +
        STEPS.map(([t, d], i) =>
            `<div style="display:grid;grid-template-columns:22px 64px 1fr;gap:6px;align-items:baseline;padding:7px 0;border-top:1px solid #eee;">` +
            `<span style="color:#3d6be0;font-weight:700;">${i + 1}</span>` +
            `<span style="font-weight:600;">${t}</span><span style="color:#444;">${d}</span></div>`).join("") +
        `<div style="color:#999;font-size:12px;padding-top:8px;border-top:1px solid #eee;">Tip: right-click a text to copy it or open a DOI.</div>`;

    const btns = document.createElement("div");
    btns.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:14px;";
    const close = () => back.remove();
    const button = (label: string, primary: boolean, fn: () => void) => {
        const b = document.createElement("button");
        b.textContent = label;
        b.style.cssText = `padding:6px 14px;border-radius:6px;cursor:pointer;font-size:13px;border:1px solid ${primary ? "#3d6be0" : "#ccc"};` +
                          `background:${primary ? "#3d6be0" : "#fff"};color:${primary ? "#fff" : "#333"};`;
        b.onclick = fn; btns.appendChild(b); return b;
    };
    button("Don't show again", false, () => { try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ } close(); });
    const ok = button("Got it", true, close);
    box.appendChild(btns);
    back.appendChild(box);
    back.onmousedown = e => { if (e.target === back) close(); };
    back.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") close(); });
    document.body.appendChild(back);
    ok.focus();
}
