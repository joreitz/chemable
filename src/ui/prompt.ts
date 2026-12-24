// src/ui/prompt.ts
// Kleiner Eingabedialog (Electron unterstützt window.prompt nicht).
// multiline: Textfeld über mehrere Zeilen (Strg+Enter bestätigt), allowEmpty: auch leer bestätigen
export function askText(opts: { title: string; hint?: string; value?: string; placeholder?: string; ok?: string; multiline?: boolean; allowEmpty?: boolean }): Promise<string | null> {
    return new Promise(resolve => {
        document.getElementById("chem-prompt")?.remove();
        const back = document.createElement("div");
        back.id = "chem-prompt";
        back.style.cssText = "position:fixed;inset:0;z-index:1200;background:rgba(20,24,32,0.18);display:flex;align-items:flex-start;justify-content:center;";
        const box = document.createElement("div");
        box.style.cssText = "margin-top:18vh;width:340px;padding:16px 18px 14px;background:#fff;border-radius:12px;" +
                            "box-shadow:0 12px 40px rgba(0,0,0,0.18);font-size:13px;line-height:1.45;color:#222;";
        const h = document.createElement("div");
        h.style.cssText = "font-size:15px;font-weight:700;margin-bottom:6px;"; h.textContent = opts.title;
        box.appendChild(h);
        if (opts.hint) {
            const p = document.createElement("div");
            p.style.cssText = "color:#666;margin-bottom:8px;"; p.textContent = opts.hint;
            box.appendChild(p);
        }
        const inp = document.createElement(opts.multiline ? "textarea" : "input") as HTMLInputElement | HTMLTextAreaElement;
        if (inp instanceof HTMLInputElement) inp.type = "text";
        inp.value = opts.value ?? ""; inp.placeholder = opts.placeholder ?? "";
        inp.style.cssText = "width:100%;box-sizing:border-box;padding:5px 7px;font-size:13px;border:1px solid #ccc;border-radius:6px;" +
                            (opts.multiline ? "height:180px;resize:vertical;font-family:inherit;line-height:1.4;" : "");
        if (opts.multiline) box.style.width = "520px";
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:12px;";
        const done = (v: string | null) => { back.remove(); resolve(v); };
        const cancel = document.createElement("button");
        cancel.textContent = "Cancel";
        cancel.style.cssText = "padding:5px 12px;border:1px solid #ccc;border-radius:6px;background:#fff;cursor:pointer;";
        cancel.onclick = () => done(null);
        const ok = document.createElement("button");
        ok.textContent = opts.ok ?? "OK";
        ok.style.cssText = "padding:5px 14px;border:1px solid #3d6be0;border-radius:6px;background:#3d6be0;color:#fff;cursor:pointer;";
        ok.onclick = () => { const v = inp.value.trim(); if (v || opts.allowEmpty) done(v); else inp.focus(); };
        row.append(cancel, ok);
        box.append(inp, row);
        back.appendChild(box);
        back.onmousedown = e => { if (e.target === back) done(null); };
        back.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.key === "Escape") done(null);
            if (e.key === "Enter" && (!opts.multiline || e.ctrlKey || e.metaKey)) ok.click();
        });
        document.body.appendChild(back);
        setTimeout(() => { inp.focus(); if (!opts.multiline) inp.select(); }, 10);
    });
}
