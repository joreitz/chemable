// src/plugins/knowitall.ts
import { ChemablePlugin, ChemableContext } from "../plugin-api";
import { generateSmiles } from "../smiles";
import { fragFromMol, smilesForName } from "../io/scheme-builder";
import { setNameImporter } from "../ui/template-menu";
import { state } from "../state";
import { uiState } from "../core/ui-state";
import { viewCenter } from "../core/view";
import { generate2DModelPython } from "../chemistry/rdkit-3d";
import { project, projectCompounds, compoundKey } from "../io/project";
import { insertCompoundCopy } from "../ui/structure-menu";
import { loadKnowItAll, kiaLookup } from "../chemistry/knowitall-db";

const isElectron = typeof window !== 'undefined' && (window as any).process && (window as any).process.type;
const electron = isElectron ? (window as any).require('electron') : null;
const path = isElectron ? (window as any).require('path') : null;

let isActive = false;

export const knowitallPlugin: ChemablePlugin = {
    id: "knowitall-pro",
    name: "KnowItAll By Noah Neuheisel",
    version: "2.0",

    onLoad: (ctx: ChemableContext) => {
        // Optionale Datenbank <Benutzerdaten>/smiles_to_name.json
        if (electron) loadKnowItAll();
        bindUI(ctx);
        // Namenssuche sitzt im Suchfeld unter "Templates" (Enter ohne Vorlagen-Treffer)
        setNameImporter(name => importByName(name, ctx));
    },

    onStateChange: (ctx: ChemableContext) => {
        ctx_fallback = ctx; 
        if (!isActive) return;
        
        const panel = document.getElementById('plugin-info-area');
        if (!panel) return;

        const smiles = generateSmiles(ctx.getAtoms(), ctx.getBonds());
        if (!smiles) { panel.innerText = "Bereit..."; return; }

        const match = kiaLookup(smiles);
        if (match) {
            panel.innerHTML = `<strong>${match.name}</strong> <small>(${match.iupac || 'Match'})</small>`;
        } else {
            panel.innerText = `SMILES: ${smiles}`;
        }
    },

    onUnload: () => {}
};

let ctx_fallback: any = null;

function bindUI(ctx: ChemableContext) {
    // --- NEUE SMILES DIALOG LOGIK ---
    const smilesDialog = document.getElementById('smiles-dialog');
    const smilesInput = document.getElementById('smiles-input') as HTMLTextAreaElement;

    function openSmilesDialog() {
        if (!smilesDialog || !smilesInput) return;
        const currentSmiles = generateSmiles(ctx.getAtoms(), ctx.getBonds()) || "";
        smilesInput.value = currentSmiles;
        smilesDialog.style.display = 'block';
        smilesInput.focus();
        smilesInput.select(); 
    }

    document.getElementById('btn-export-smiles')?.addEventListener('click', openSmilesDialog);
    document.getElementById('btn-import-smiles')?.addEventListener('click', openSmilesDialog);
    document.getElementById('btn-smiles')?.addEventListener('click', openSmilesDialog); 

    // Fenster Aktionen
    document.getElementById('btn-dialog-close')?.addEventListener('click', () => {
        if (smilesDialog) smilesDialog.style.display = 'none';
    });

    document.getElementById('btn-dialog-import')?.addEventListener('click', () => {
        if (!smilesInput) return;
        const val = smilesInput.value.trim();
        const currentSmiles = generateSmiles(ctx.getAtoms(), ctx.getBonds()) || "";
        
        if (val && val !== currentSmiles) {
            importSmilesDirectly(val, ctx); // DIREKT importieren
        }
        if (smilesDialog) smilesDialog.style.display = 'none';
    });

    // --- KNOWITALL DIALOG ---
    const dialog = document.getElementById('knowitall-dialog');
    const open = () => {
        if (!dialog) return;
        dialog.style.display = 'block';
        input?.focus(); input?.select();
    };
    document.getElementById('btn-knowitall')?.addEventListener('click', open);
    // Strg+K öffnet die Suche, Esc schließt sie
    document.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); open(); }
        else if (e.key === "Escape" && dialog?.style.display === "block") dialog.style.display = "none";
    });
    document.getElementById('btn-close-knowitall')?.addEventListener('click', () => {
        if (dialog) dialog.style.display = 'none';
    });

    const searchBtn = document.getElementById('knowitall-search-btn');
    const input = document.getElementById('knowitall-input') as HTMLInputElement;
    const resultsList = document.getElementById('knowitall-results');

    // Eigene benannte Strukturen (aktuelle Zeichnung + Projektordner) zuerst – ohne Internet
    function showLocal(query: string): number {
        if (!resultsList) return 0;
        resultsList.innerHTML = "";
        const q = compoundKey(query);
        if (!q) return 0;
        const hits = projectCompounds().filter(c => c.key.includes(q)).slice(0, 8);
        for (const c of hits) {
            const o = c.occurrences[0];
            const li = document.createElement('li');
            li.style.cssText = "padding:7px 10px;border-bottom:1px solid #f0f0f0;cursor:pointer;";
            li.innerHTML = `<b style="color:#2a62d4;">${c.name.replace(/</g, "&lt;")}</b> <span style="color:#666;font-size:12px;">${o?.formula ?? ""} · ${o?.file && o.file !== project.file ? path.basename(o.file) : "this drawing"}</span>`;
            li.title = "Your structure – inserts a copy with the same name";
            li.onmouseenter = () => li.style.background = "#e6f2ff";
            li.onmouseleave = () => li.style.background = "transparent";
            li.onclick = () => { insertCompoundCopy(c); if (dialog) dialog.style.display = 'none'; };
            resultsList.appendChild(li);
        }
        return hits.length;
    }
    // Beim Tippen: eigene Strukturen sofort, PubChem-Vorschläge kurz danach
    let timer: any = null, seq = 0;
    input?.addEventListener('input', () => {
        showLocal(input.value.trim());
        clearTimeout(timer);
        if (input.value.trim().length >= 3) timer = setTimeout(() => suggest(false), 400);
    });

    const suggest = async (importIfNone: boolean) => {
        const query = input.value.trim();
        if (!query || !resultsList) return;
        const my = ++seq;

        const nLocal = showLocal(query);
        const wait = document.createElement('li');
        wait.style.padding = "10px"; wait.textContent = "Searching PubChem…";
        resultsList.appendChild(wait);

        try {
            const res = await fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/autocomplete/compound/${encodeURIComponent(query)}/json`);
            const data = await res.json();
            if (my !== seq) return;           // inzwischen weitergetippt
            const terms = data.dictionary_terms?.compound || [];
            wait.remove();

            if (terms.length === 0) {
                if (nLocal) return;           // eigene Treffer reichen
                if (!importIfNone) { resultsList.innerHTML = "<li style='padding:10px;color:#666;'>No suggestions. Enter tries the name directly.</li>"; return; }
                resultsList.innerHTML = "<li style='padding:10px;'>No suggestions, trying the name directly…</li>";
                await importByName(query, ctx);
                if (dialog) dialog.style.display = 'none';
                return;
            }

            terms.slice(0, 15).forEach((term: string) => {
                const li = document.createElement('li');
                li.innerText = term;
                li.style.padding = "8px 10px";
                li.style.borderBottom = "1px solid #f0f0f0";
                li.style.cursor = "pointer";
                li.onmouseenter = () => li.style.background = "#e6f2ff";
                li.onmouseleave = () => li.style.background = "transparent";

                li.addEventListener('click', () => {
                    importByName(term, ctx);
                    if (dialog) dialog.style.display = 'none';
                });
                resultsList.appendChild(li);
            });
        } catch (e) { if (my === seq) { wait.style.color = "red"; wait.textContent = nLocal ? "PubChem not reachable – your structures are listed above." : "PubChem not reachable (offline?)."; } }
    };
    searchBtn?.addEventListener('click', () => { clearTimeout(timer); suggest(true); });

    input?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { clearTimeout(timer); suggest(true); }
    });
}

// SMILES -> RDKit-2D-Layout -> Zeichnung, mit Keilen/Strichen, Ladungen und Radikalen aus RDKit,
// Maßstab = eingestellte Bindungslänge. Platz: rechts neben der Zeichnung, sonst Mitte der Ansicht.
async function importSmilesDirectly(smiles: string, ctx: ChemableContext) {
    try {
        document.body.style.cursor = "wait";
        const mol = await generate2DModelPython(smiles);
        const frag = fragFromMol(mol, uiState.currentBondLength, uiState.currentFontSize);
        const old = state.getAtoms();
        const c = viewCenter();
        let dx = c.x - (frag.minX + frag.maxX) / 2;
        const dy = c.y - (frag.minY + frag.maxY) / 2;
        if (old.length) dx = Math.max(dx, Math.max(...old.map(a => a.x)) + uiState.currentBondLength * 2 - frag.minX);
        for (const a of frag.atoms) { a.x += dx; a.y += dy; }
        state.saveState();
        state.setAtoms([...old, ...frag.atoms]);
        state.setBonds([...state.getBonds(), ...frag.bonds]);
        state.selectAtoms(frag.atoms.map(a => a.id));
        ctx.render();
    } catch (e) {
        ctx.showMessage(`SMILES import failed: ${(e as Error).message}`);
    } finally {
        document.body.style.cursor = "default";
    }
}

async function importByName(query: string, ctx: ChemableContext) {
    try {
        document.body.style.cursor = "wait";
        // KnowItAll-Datenbank, sonst PubChem – mit Stereoinformation (isomerer SMILES)
        const { smiles } = await smilesForName(query);
        await importSmilesDirectly(smiles, ctx);

    } catch (e) {
        ctx.showMessage(`Name lookup failed: ${(e as Error).message}`);
    } finally { 
        document.body.style.cursor = "default"; 
    }
}