// src/ui/toolbar.ts
import { cleanUp, scaleToBondLength } from "../chemistry/layout";
import { copyForWord, copyAsSvg } from "../core/office-clipboard";
import { uiState } from "../core/ui-state";
import { state } from "../state";
import { generateHighResPNG } from "../export";

const isElectron = typeof window !== 'undefined' && (window as any).process && (window as any).process.type;

let modeBtn: string | undefined;     // Knopf, der den Modus gesetzt hat (Shapes und Orbitals teilen sich "shape")

export function setMode(mode: any, activeBtnId?: string) {
        if (mode !== uiState.editMode) {
            modeBtn = undefined;
            // Nach einem anderen Werkzeug zeichnet Draw wieder normale Bindungen
            if (mode === "draw") uiState.currentBondType = 1;
        }
        if (activeBtnId) modeBtn = activeBtnId;
        uiState.editMode = mode;
        refreshTools();

        const canvas = document.getElementById('chemBoard') as HTMLCanvasElement;
        if (canvas) {
            if (mode === "erase") canvas.style.cursor = "not-allowed";
            else if (mode === "move") canvas.style.cursor = "move";
            else if (mode === "select") canvas.style.cursor = "default";
            else if (mode === "pan") canvas.style.cursor = "grab";
            else canvas.style.cursor = "crosshair";
        }
    }

// Hervorhebung und Untermenüs aus dem Modus ableiten: Draw zeigt die Bindungsarten, 3D tools die 3D-Werkzeuge
export function refreshTools() {
    const mode = uiState.editMode as string;
    const is3d = mode === "rotate_3d" || mode === "align_3d";
    document.querySelectorAll('#toolbar .tool-btn').forEach(el => el.classList.remove('active'));
    const main = mode === "draw" ? "btn-draw" : is3d ? "btn-3d-tools"
        : modeBtn ?? (mode === "shape" ? "btn-shapes" : `btn-${mode.replace(/_/g, "-")}`);
    (document.getElementById(main) ?? document.getElementById(`btn-${mode}`))?.classList.add('active');
    document.getElementById('draw-sub')?.classList.toggle('open', mode === "draw");
    document.getElementById('tools3d-sub')?.classList.toggle('open', is3d);
    if (mode === "draw") document.querySelector(`#draw-sub [data-bond="${uiState.currentBondType}"]`)?.classList.add('active');
    if (is3d) document.getElementById(mode === "rotate_3d" ? 'btn-rotate-3d' : 'btn-align-3d')?.classList.add('active');
}

// Zeichnen mit einer Bindungsart (1 normal, 5 Keil, 6 gestrichelt, 7 Anknüpfungspunkt)
export function drawWith(type: number) {
    setMode("draw");
    uiState.currentBondType = type;
    refreshTools();
}

export function initToolbar(render: () => void, performUndo: () => void, performRedo: () => void = () => {}) {

    // --- WERKZEUGE ---
    document.getElementById('btn-draw')?.addEventListener('click', () => drawWith(1));
    document.querySelectorAll<HTMLElement>('#draw-sub [data-bond]').forEach(b =>
        b.addEventListener('click', () => drawWith(Number(b.dataset.bond))));
    // 3D tools öffnet sich mit der Rotation
    document.getElementById('btn-3d-tools')?.addEventListener('click', () => setMode("rotate_3d"));
    document.getElementById('btn-move')?.addEventListener('click', () => setMode("move"));
    document.getElementById('btn-pan')?.addEventListener('click', () => setMode("pan"));
    document.getElementById('btn-erase')?.addEventListener('click', () => setMode("erase"));
    document.getElementById('btn-select')?.addEventListener('click', () => { setMode("select"); });
    document.getElementById('btn-arrow')?.addEventListener('click', () => setMode("arrow"));
    document.getElementById('btn-text')?.addEventListener('click', () => setMode("text"));
    document.getElementById('btn-rotate-3d')?.addEventListener('click', () => setMode("rotate_3d"));
    document.getElementById('btn-test-3d')?.addEventListener('click', () => {
        let toggle = false;
        state.getAtoms().forEach(a => {
            a.orig3DX = a.x;
            a.orig3DY = a.y;
            a.orig3DZ = toggle ? 40 : -40; 
            a.z = a.orig3DZ;
            toggle = !toggle;
        });
        render();
    });
    document.getElementById('btn-toggle-3d')?.addEventListener('click', (e) => {
    // Globalen State umkehren
    state.set3DMode(!state.is3DMode); 
    
    // Button-Text anpassen
    const btn = e.target as HTMLButtonElement;
    btn.innerText = state.is3DMode ? "2D mode" : "3D mode";
    
    // Canvas neu zeichnen
    render(); 
    });
    document.getElementById('btn-align-3d')?.addEventListener('click', () => setMode("align_3d"));

    // --- AKTIONEN ---
    document.getElementById('btn-clear')?.addEventListener('click', () => { state.clear(); render(); });
    document.getElementById('btn-undo')?.addEventListener('click', performUndo);
    document.getElementById('btn-redo')?.addEventListener('click', performRedo);
    document.getElementById('btn-export-png')?.addEventListener('click', () => {
    const atoms = state.getAtoms();
    const bonds = state.getBonds();
    
    if (atoms.length === 0 && state.getGraphics().length === 0) {
        alert("No structure to export.");
        return;
    }

    try {
        document.body.style.cursor = "wait";
        

        let currentFontSize = 16;
        const fontSizeInput = document.getElementById('font-size-slider') as HTMLInputElement;
        if (fontSizeInput) { currentFontSize = parseInt(fontSizeInput.value) || 16; }
        
        // Schriftgröße als 3. Parameter übergeben
        const dataUrl = generateHighResPNG(atoms, bonds, uiState.currentFontSize);
        if (dataUrl) {
            const bin = atob(dataUrl.split(",")[1]);
            const buf = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
            const url = URL.createObjectURL(new Blob([buf], { type: "image/png" }));

            const link = document.createElement("a");
            link.download = "molekuel.png";
            link.href = url;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        }
    } catch (err) {
        alert("Error while creating PNGs: " + err);
    } finally {
        document.body.style.cursor = "default";
    }
    });
    
    //  Toggle
    document.getElementById('btn-grid')?.addEventListener('click', () => {
        uiState.showGrid = !uiState.showGrid;
        const btn = document.getElementById('btn-grid');
        if (btn) btn.innerText = uiState.showGrid ? "Grid: On" : "Grid: Off";
        render();
    });
    document.getElementById('btn-toggle-hydrogens')?.addEventListener('click', () => {
        uiState.showImplicitHydrogens = !uiState.showImplicitHydrogens;
        const btn = document.getElementById('btn-toggle-hydrogens');
        if (btn) btn.innerText = uiState.showImplicitHydrogens ? "Hydrogens: On" : "Hydrogens: Off";

        render(); // Direkt neu zeichnen!
    });

    // Warnings Toggle
    document.getElementById('btn-warnings')?.addEventListener('click', () => {
        uiState.showValenceWarnings = !uiState.showValenceWarnings;
        const btn = document.getElementById('btn-warnings');
        if (btn) btn.innerText = uiState.showValenceWarnings ? "Warnings: On" : "Warnings: Off";
        render();
    });
    // Für Word/Office kopieren (Auswahl, sonst alles)
    document.getElementById('btn-copy-word')?.addEventListener('click', () => { copyForWord(); });
    document.getElementById('btn-copy-svg')?.addEventListener('click', () => { copyAsSvg(); });

    // Aufräumen: nur die Atompositionen der gewählten (sonst aller) Moleküle, alles andere bleibt
    document.getElementById('btn-clean')?.addEventListener('click', () => cleanUp(render));
    document.getElementById('btn-scale-bonds')?.addEventListener('click', () => scaleToBondLength(render));

    // Charges
    document.getElementById('btn-charge-plus')?.addEventListener('click', () => setMode("charge_plus"));
    document.getElementById('btn-charge-minus')?.addEventListener('click', () => setMode("charge_minus"));
    document.getElementById('btn-radical')?.addEventListener('click', () => setMode("radical"));
    document.getElementById('btn-lone_pair')?.addEventListener('click', () => setMode("lone_pair"));
    refreshTools();
}