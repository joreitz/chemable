// src/ui/toolbar.ts
import { cleanUp, scaleToBondLength } from "../chemistry/layout";
import { copyForWord, copyAsSvg } from "../core/office-clipboard";
import { uiState } from "../core/ui-state";
import { state } from "../state";
import { generateHighResPNG } from "../export";
import { ICONS } from "./icons";
import { toggleTemplateMenu } from "./template-menu";
import { namesVisible, stereoVisible, setNamesVisible, setStereoVisible } from "./name-overlay";
import { cutMode, setCutMode, flipCuts, clearCuts } from "./fragment-tool";

const isElectron = typeof window !== 'undefined' && (window as any).process && (window as any).process.type;

// IUPAC-Namen und Stereo-Angaben: Beschriftung der Menüpunkte, Umschalten auch per Strg+I
let rerenderNames: () => void = () => {};
function syncNameBtns() {
    const iupac = document.getElementById('btn-iupac'), stereo = document.getElementById('btn-stereo-labels');
    if (iupac) iupac.innerText = `IUPAC names: ${namesVisible() ? "On" : "Off"}`;
    if (stereo) stereo.innerText = `Stereo labels: ${stereoVisible() ? "On" : "Off"}`;
}
export function toggleNames() { setNamesVisible(!namesVisible()); syncNameBtns(); rerenderNames(); }

let modeBtn: string | undefined;     // Knopf, der den Modus gesetzt hat (Shapes und Orbitals teilen sich "shape")

export function setMode(mode: any, activeBtnId?: string) {
        if (mode !== uiState.editMode) {
            modeBtn = undefined;
            // Nach einem anderen Werkzeug zeichnet Draw wieder normale Bindungen
            if (mode === "draw") uiState.currentBondType = 1;
        }
        if (activeBtnId) modeBtn = activeBtnId;
        // Schnitte sind eine Momentaufnahme und gehören nicht zur Zeichnung: beim Werkzeugwechsel weg
        if (mode !== "fragment" && uiState.editMode === "fragment") clearCuts();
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

// Hervorhebung in der Werkzeugleiste und Inhalt der Kontextzeile (oben) aus dem Modus ableiten
const CHARGE_MODES = ["charge_plus", "charge_minus", "radical", "lone_pair"];
const CHARGE_BTN: Record<string, string> = { charge_plus: "btn-charge-plus", charge_minus: "btn-charge-minus", radical: "btn-radical", lone_pair: "btn-lone_pair" };
let lastCharge = "charge_plus";
const HINTS: Record<string, string> = {
    draw: "Hover an atom: letters set the element, 1/2/3 add bonds",
    select: "Shift adds · double-click selects a molecule",
    move: "Drag atoms · drag the middle of a single bond to curve it",
    erase: "Click atoms, bonds or shapes to delete them",
    text: "Click on the canvas to write",
    pan: "Drag to move the view · anytime: Space + drag",
    shape: "Drag on the canvas · pick another shape in the panel",
    geometry: "Click on the canvas to place the geometry",
    arrow: "Drag to draw an arrow",
    charge_plus: "Click an atom", charge_minus: "Click an atom", radical: "Click an atom", lone_pair: "Click beside an atom",
    rotate_3d: "Drag to rotate", align_3d: "Click two atoms",
    fragment: "Click bonds to cut them · formula and mass appear above each piece · cuts are not saved",
};
export function refreshTools() {
    const mode = uiState.editMode as string;
    const is3d = mode === "rotate_3d" || mode === "align_3d";
    const isCharge = CHARGE_MODES.includes(mode);
    if (isCharge) lastCharge = mode;
    document.querySelectorAll('#toolbar .tool-btn, #context-bar .tool-btn').forEach(el => el.classList.remove('active'));
    const main = mode === "draw" ? "btn-draw" : is3d ? "btn-3d-tools" : isCharge ? "btn-atom-tools"
        : modeBtn ?? (mode === "shape" ? "btn-shapes" : `btn-${mode.replace(/_/g, "-")}`);
    (document.getElementById(main) ?? document.getElementById(`btn-${mode}`))?.classList.add('active');
    document.querySelectorAll<HTMLElement>('#context-bar .ctx-group').forEach(g =>
        g.classList.toggle('open', (g.dataset.modes ?? "").split(" ").includes(mode)));
    if (mode === "draw") document.querySelector(`#draw-sub [data-bond="${uiState.currentBondType}"]`)?.classList.add('active');
    if (is3d) document.getElementById(mode === "rotate_3d" ? 'btn-rotate-3d' : 'btn-align-3d')?.classList.add('active');
    if (isCharge) document.getElementById(CHARGE_BTN[mode])?.classList.add('active');
    if (mode === "fragment") {
        document.getElementById(`btn-frag-${cutMode()}`)?.classList.add('active');
        const flip = document.getElementById('btn-frag-flip');
        if (flip) flip.style.display = cutMode() === "ionic" ? "" : "none";
    }
    const hint = document.getElementById('ctx-hint');
    if (hint) hint.textContent = HINTS[mode] ?? "";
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
    document.getElementById('btn-fragment')?.addEventListener('click', () => setMode("fragment"));
    for (const m of ["radical", "ionic", "hydrogen"] as const) {
        document.getElementById(`btn-frag-${m}`)?.addEventListener('click', () => { setCutMode(m); refreshTools(); render(); });
    }
    document.getElementById('btn-frag-flip')?.addEventListener('click', () => { flipCuts(); render(); });
    document.getElementById('btn-frag-clear')?.addEventListener('click', () => { clearCuts(); render(); });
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
    
    // IUPAC-Namen und Stereo-Angaben (nur Anzeige)
    const stereoBtn = document.getElementById('btn-stereo-labels');
    syncNameBtns();
    rerenderNames = render;
    document.getElementById('btn-iupac')?.addEventListener('click', toggleNames);
    stereoBtn?.addEventListener('click', () => { setStereoVisible(!stereoVisible()); syncNameBtns(); render(); });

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

    // Werkzeugleiste: Ladungen (zuletzt benutzte Art), Vorlagen, Rückgängig
    document.getElementById('btn-atom-tools')?.addEventListener('click', () => setMode(lastCharge));
    document.getElementById('btn-rail-templates')?.addEventListener('click', () => toggleTemplateMenu());
    document.getElementById('btn-rail-undo')?.addEventListener('click', performUndo);
    document.getElementById('btn-rail-redo')?.addEventListener('click', performRedo);
    // Knöpfe der Kontextzeile, die einen Menüpunkt auslösen
    document.querySelectorAll<HTMLElement>('#context-bar [data-click]').forEach(b =>
        b.addEventListener('click', () => document.getElementById(b.dataset.click!)?.click()));
    document.querySelectorAll<HTMLElement>('[data-icon]').forEach(b => { if (ICONS[b.dataset.icon!]) { b.setAttribute('aria-label', b.textContent?.trim() ?? ""); b.innerHTML = ICONS[b.dataset.icon!]; } });
    const BOND_ICON: Record<string, string> = { "1": "bond", "5": "wedge", "6": "hash", "7": "wavy", "8": "coord" };
    document.querySelectorAll<HTMLElement>('#draw-sub [data-bond]').forEach(b => { b.setAttribute('aria-label', b.textContent?.trim() ?? ""); b.innerHTML = ICONS[BOND_ICON[b.dataset.bond!]] ?? b.innerHTML; });

    // Charges
    document.getElementById('btn-charge-plus')?.addEventListener('click', () => setMode("charge_plus"));
    document.getElementById('btn-charge-minus')?.addEventListener('click', () => setMode("charge_minus"));
    document.getElementById('btn-radical')?.addEventListener('click', () => setMode("radical"));
    document.getElementById('btn-lone_pair')?.addEventListener('click', () => setMode("lone_pair"));
    refreshTools();
}