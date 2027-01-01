// src/ui/help-guide.ts
// Funktionsübersicht (Help → Feature guide…, F1) und einmaliger Hinweis auf das Help-Menü beim ersten Start.
const HINT_KEY = "chemable-help-hint-seen";
const IMG = "assets/help/";

interface Section {
    id: string;
    title: string;
    where: string;          // wo man es findet
    body: string;           // kurzer Text (HTML, statisch)
    img?: string;
    marks?: [number, number, string][];   // nummerierte Markierungen auf dem Bild (x %, y %, Text)
}

const k = (s: string) => `<kbd>${s}</kbd>`;

const SECTIONS: Section[] = [
    {
        id: "overview", title: "Where things are", where: "Everything starts from these areas.",
        body: `<p>Tools on the left, their options in the bar on top, project and structures on the right.
               ${k("Ctrl+B")} hides the side panel. Drag a bar to another edge of the window to dock it there.
               Right-click the canvas for the most common actions on the selection.</p>`,
        img: "overview.webp",
        marks: [[10, 2.6, "Menus: File, Edit, View, Data, Help"],
                [42, 2.6, "Options of the active tool: bond types, elements, charges …"],
                [1.6, 38, "Tools: select, draw, text, charges, eraser, templates, name search, shapes, 3D"],
                [30, 25, "Canvas: your drawing"],
                [90, 14, "Side panel: project files, structures, analytics"],
                [50, 75, "Reaction table of the drawing"]],
    },
    {
        id: "draw", title: "Drawing", where: "Tools on the left · options in the bar on top",
        body: `<ul>
            <li><b>Draw</b> ${k("D")}: drag from an atom or the empty canvas for a bond. Click a bond again for double and triple.
                The bar on top has the bond types: normal, <b>wedge</b> ${k("W")}, <b>hash</b> ${k("Q")} or ${k("G")}, <b>attach</b> (wavy) and <b>coord</b>, and four element slots. Over a bond, ${k("W")} / ${k("Q")} turn it into a
                wedge or hash (again: flip); over an atom, ${k("1")} adds a carbon (keep pressing for a zigzag chain). Reaction arrows
                snap to horizontal, vertical and 30/45/60° (${k("Ctrl")}: free). <b>Coord</b> draws a dashed coordination bond from a ligand to a metal; neither side loses a hydrogen.</li>
            <li><b>Lasso</b> ${k("L")} selects atoms, arrows and shapes. ${k("Ctrl")}+click or ${k("Ctrl")}+lasso adds to the selection,
                double-click selects a whole molecule, ${k("Ctrl+A")} selects everything.</li>
            <li><b>Move</b> ${k("M")} moves atoms (drag the middle of a single bond to curve it), <b>Eraser</b> ${k("E")}, <b>Text</b> ${k("T")}.</li>
            <li><b>Zoom</b>: ${k("Ctrl")}+mouse wheel zooms to the pointer, ${k("Ctrl++")} ${k("Ctrl+−")}, ${k("Ctrl+0")} back to 100 %.
                Double-click the percentage at the bottom right to fit the drawing.</li>
            <li><b>Pan</b> moves the view. Anytime: the mouse wheel, hold ${k("Space")} and drag, or use the middle mouse button.</li>
            <li><b>Element slots</b> (C, N, O, S) in the bar on top set the element for new atoms; <b>PSE…</b> puts any other element into the selected slot.</li>
            <li><b>Charges</b> (⊕ in the tools): charge, radical and lone pair, chosen in the bar on top.</li>
            <li><b>Styles → Bond length</b> sets the bond length. <b>Edit → Scale to standard bond length</b> brings small
                structures (e.g. from ChemDraw) to that length. <b>Edit → Clean up structure</b> ${k("Ctrl+Shift+K")}
                tidies lengths, angles and rings. Macrocycles drawn as a chain with a long closing bond become round;
                stereocentres and E/Z stay as drawn.</li></ul>`,
        img: "draw.webp",
    },
    {
        id: "hotkeys", title: "Hotkeys", where: "Edit → Hotkeys…",
        body: `<p>Point at an atom or bond and type:</p><ul>
            <li>a letter sets the element (${k("Shift")} for the capital letter, e.g. Cl)</li>
            <li>capitals add groups: ${k("P")} Ph, ${k("M")} Me, ${k("E")} Et, ${k("O")} OMe, ${k("A")} Ac, ${k("T")} TMS. Such labels sit on the bonded atom and mirror in blocks when the bond
                comes from the right (OTBS → TBSO); mark your own blocks with ~ (O~BOM → BOMO, the ~ is not shown).
                Set your own in the dialog, also as SMILES, e.g. <code>4={C1CCC1}</code></li>
            <li>${k("1")} ${k("2")} ${k("3")} add a carbon with a single, double or triple bond; on a bond they set its order</li>
            <li>${k("+")} ${k("−")} ${k("*")} ${k(":")} charge, radical, lone pair; ${k("Del")} deletes</li></ul>
            <p>${k("Ctrl+Z")} undo, ${k("Ctrl+Y")} redo, ${k("Ctrl+S")} save, ${k("Ctrl+C")} copy for Word and other Office programs.</p>`,
        img: "hotkeys.webp",
    },
    {
        id: "pse", title: "Periodic table", where: "Draw → PSE… in the bar on top",
        body: `<p>Pick any element. It becomes the chosen atom, so the next atoms you draw use it.</p>`,
        img: "pse.webp",
    },
    {
        id: "shapes", title: "Arrows, shapes and orbitals", where: "Tools on the left: arrow, orbital, geometry · ⊕ charges",
        body: `<ul>
            <li><b>Shapes</b>: reaction, equilibrium and curved arrows, boxes, brackets, line width and corner radius.</li>
            <li><b>Orbitals</b>: s, p, d, f and hybrid orbitals in glass, comic or flat style, tilted and rotated.</li>
            <li><b>Geometry</b>: coordination geometries (tetrahedral, octahedral, …) around a central atom.</li>
            <li><b>Atom</b> row: ⊕ ⊖ charge, • radical, : lone pair.</li></ul>`,
        img: "shapes.webp",
    },
    {
        id: "templates", title: "Templates and residues", where: "Ring tool in the tools · Ctrl+T or / searches · right-click → Save as template / residue",
        body: `<ul>
            <li><b>Templates</b> ${k("Ctrl+T")} or ${k("/")}: type to search, ${k("Enter")} takes the first hit. <b>Rings</b>, <b>3D</b> drawings in perspective
                (chair with axial and equatorial H, boat, decalin, adamantane, norbornane, cubane, glucose …) and your own templates.</li>
            <li>Point at an atom to attach, at a bond to fuse, or at empty space; click, turn with the mouse, click again.</li>
            <li>Where bonds cross, the bond in front leaves a small gap in the one behind. The bond drawn last is in front.</li>
            <li>Save your own: select a structure, right-click → <b>Save as template</b>.</li>
            <li><b>Residues</b> like OTf or CO<sub>2</sub>Me: draw the group with an <b>Attach</b> bond, select it,
                right-click → <b>Save as residue</b>. Its label counts in formula and molar mass. Residues are listed under
                Templates too: click for the structure, <b>Label</b> for the abbreviation. <b>File → Residues folder</b> holds them.
                Tick <b>Ligand</b> for COD, PPh<sub>3</sub> and the like: they keep all hydrogens and attach with a coordination bond.</li></ul>`,
        img: "templates.webp",
    },
    {
        id: "structures", title: "Structures, names, atom numbers", where: "Side panel → Structures · right-click a structure",
        body: `<p>Every structure gets its formula and molar mass. Name it here; the same name means the same compound
               in every drawing and table of the project folder. <b>Show names on canvas</b> writes the names under the structures.</p>
               <p><b>Insert by name</b>: type a compound name in the template search (ring tool, ${k("Ctrl+T")}) and press Enter
               when no template matches. It is looked up in the local database, then on PubChem. <b>KnowItAll</b> (magnifier in the tools,
               ${k("Ctrl+K")}) lists your named structures and PubChem suggestions while you type.</p>
               <p><b>Atom numbers</b> (right-click a structure): <b>Number atoms</b> numbers the carbons, rings first;
               <b>Number atoms by clicking</b> sets 1, 2, 3 … in the order you click. The numbers stay with the atoms,
               new carbons get the next number, and they appear in print and export.</p>
               <p><b>IUPAC names</b> (View menu or ${k("Ctrl+I")}): the systematic name appears in light grey under each structure while you draw,
               right-click → <b>Copy IUPAC name</b>. <b>Stereo labels</b> marks R/S at stereocentres and E/Z at double bonds,
               taken from wedges and the drawn geometry. Both are for the screen only and never exported.
               Covered: chains, rings, about 150 fused systems (steroids, sugar acetals, common heterocycles), bicyclic and spiro systems,
               the usual functional groups including sulfonamides, carbamates, oximes and hydrazones, carboxylates and alkoxides.
               Complexes get additive names with κ, η, μ and cis/trans for square-planar centres: cisplatin, ferrocene,
               carbenes (Grubbs, NHC), chelates (dppe, BINAP, ppy, EDTA) and symmetric dinuclear complexes such as Rh<sub>2</sub>(OAc)<sub>4</sub>.
               Draw neutral ligands with a <b>Coord</b> bond or as a label (NH<sub>3</sub>, H<sub>2</sub>O, PPh<sub>3</sub>, py, CO, Cp, COD),
               a plain bond to a bare atom counts as anionic (Cl, OAc, Me).
               Not yet: unsymmetrical or mixed-metal polynuclear complexes, ureas, thiocarbonyls, amidines, organic cations
               and larger bridged systems.</p>
               <p><b>Fragment</b> (tool on the left): click bonds to cut them and read formula, molar mass and exact mass
               above every piece. <b>Radical</b> splits the bond evenly, so the pieces add up to the whole molecule;
               <b>Ionic</b> gives the electron pair to the more electronegative side (<b>Flip</b> swaps it);
               <b>+H</b> caps both ends with hydrogen. A coordination bond always lets the ligand leave as it is drawn.
               Cut a ring twice to open it. The drawing is never changed and the cuts are gone when you pick another tool.</p>`,
        img: "structures.webp",
    },
    {
        id: "project", title: "Project folder", where: "File → Open Folder · side panel → Files",
        body: `<ul>
            <li>The explorer shows the drawings, ChemDraw files (.cdxml) and tables of the folder. Each table sits
                under the drawing it belongs to. <b>＋</b> new drawing, <b>▦</b> new table, <b>?</b> how projects work.</li>
            <li>Switching drawings saves the open one, together with its undo history. ${k("Ctrl+S")} saves anytime.
                Tables save automatically. Files outside the folder still ask before closing.</li>
            <li><b>Data → Project files</b> or ${k("Ctrl+B")} shows or hides the side panel.</li></ul>`,
        img: "project.webp",
    },
    {
        id: "table", title: "Reaction tables", where: "Data → New reaction table · ▦ in Files or Structures",
        body: `<ul>
            <li><b>Fill from drawing</b> adds the compounds of the scheme with their molar masses, reagents and solvents from the arrow text.
                Unnamed structures get the name or number they already have elsewhere in the project, else the next free number.
                With several arrows, select one step first.</li>
            <li>Pick the reference (<b>Ref</b>) and enter its mass or amount; set equivalents. n, m and V of the others follow,
                densities and concentrations included.</li>
            <li>Enter the mass of the product for the yield. Notes and the procedure go below the table.</li>
            <li>Placeholders in the procedure are filled in for print, export and copy: <code>{SM}</code> / <code>{P}</code>
                starting material / product, <code>{SM.m}</code> mg, <code>{SM.n}</code> mmol, <code>{MeOH.V}</code> mL,
                <code>{NaBH4.equiv}</code>, <code>{P.yield}</code> %. A grey preview shows the result.</li>
            <li><b>Reaction control</b> under the notes: attach the crude NMR, a TLC photo or another spectrum (or drop it there).
                The file is copied into the project.</li></ul>`,
        img: "table.webp",
    },
    {
        id: "export", title: "Copy, print and export tables", where: "Reaction table → Copy ▾, Print…, Export ▾",
        body: `<ul>
            <li><b>Copy</b> pastes the table into Word, Excel or an ELN. <b>Copy ▾</b> chooses the columns for copy, print and export.</li>
            <li><b>Print…</b> lays out the scheme, the table and the procedure on one page; save it as PDF.
                <b>Side fields…</b> adds a box with blanks next to the procedure (reaction time, Rf, column …).</li>
            <li><b>Export ▾</b>: Word (.docx), Excel (.xlsx), LaTeX (.tex or copied) and PDF.</li></ul>`,
        img: "export.webp",
    },
    {
        id: "analytics", title: "Analytics and SI", where: "Side panel → Analytics · Data → Analytics · right-click a structure",
        body: `<ul>
            <li><b>Overview</b>: one row per compound, one column per method. Rf, mp and [α] are typed into the cell;
                click a cell to mark a measurement as done (○), double-click to enter the data. ★ marks important compounds.</li>
            <li><b>Compound</b>: NMR (all nuclei, 2D), IR, HRMS, MS, UV/Vis, CD, EPR, mp, Rf, [α], elemental analysis and more.
                The spectrum is on the left, the peak list on the right; <b>Pick peaks</b> takes peaks from the spectrum by clicking.
                HRMS and EA values are calculated from the structure.</li>
            <li><b>Import ▾</b>: TopSpin folders, JCAMP-DX, EPR (.DSC/.DTA), CSV, PDF, pictures (or drop them), and SI text from
                MestReNova or TopSpin. Files are copied into the project.</li>
            <li><b>Procedure</b> (top card of a compound): the paragraph the SI prints before the data lines. It comes from the
                reaction table that has this compound as its product – pick the one you mean if there are several.
                <b>Edit SI procedure…</b> writes the SI version into that table, separate from your lab notes: short steps
                become sentences (<i>MgSO4 / brine, column 10:1</i>), amounts come from the table ({P.m} mg, {P.yield} %), and
                <b>Appearance</b> fills the "as a colourless oil" at the end. <b>Phrases…</b> is the list of steps and their
                sentences, yours to change.</li>
            <li><b>Style…</b>: presets (international or German thesis), decimals, NMR heading, Hz after every coupling,
                HRMS formula as formula + adduct (C<sub>3</sub>H<sub>6</sub>OH), order of the methods and
                the layout of each compound. <b>Copy ▾ → Block</b> copies one compound in this form.</li>
            <li><b>Methods…</b>: your own formats – fields and columns with <b>+</b>, units, an example picture and the SI line.
                <b>SI document…</b> lays out all compounds: print, PDF or copy to Word.</li></ul>`,
    },
    {
        id: "reactions", title: "Reaction templates, names and graph", where: "Data → Name reaction…, Suggest precursors…, Apply reaction template…, Reaction graph",
        body: `<ul>
            <li><b>Name reaction</b>: draw educts, arrow and product, then Chemable looks for the named reaction that turns
                the one into the other. The comparison runs over the structures, not over words, and a name only counts when
                the pattern really gives your product. The marks show what the pattern claims: the atoms of the reaction centre,
                new bonds in green, breaking ones dashed red. Everything else is your own rest and stays as drawn.
                Whether the step is feasible, sterically and otherwise, remains your call.</li>
            <li><b>Suggest precursors</b> goes the other way: select the structure you want to make, and Chemable lists the
                disconnections a named reaction could close, best first. Each route names the two building blocks with your
                rests already on the right halves, marks the bond it cuts, and says why it ranks where it does. Every route
                has passed the check that the same pattern, run forwards, gives your structure back. Below them come the
                <b>transformations</b>: one precursor, no new bond to the skeleton, just a functional group that changes –
                isopropanol from acetone rather than from a Grignard. The score ranks plausibility, it is no yield prediction.</li>
            <li>Before inserting, the card shows what you get: a <b>name</b> for every precursor and for the target (same name =
                same compound, so tables and analytics find them again) and the <b>text at the arrow</b>, taken from your own
                reaction template of that name or from the built-in list of typical conditions. Both are yours to edit; <b>+</b>
                next to a precursor draws that fragment alone.</li>
            <li>Reactions of your own count in both tools: put them in <b>named-reactions.yaml</b> in the Chemable folder
                (link <i>your reactions</i> at the bottom of either card) and they are searched like the built-in ones.</li>
            <li>Save a table as a reaction type: <b>More ▾ → Save as reaction template</b>. The procedure comes along:
                names and amounts become placeholders, so it fits the next batch.</li>
            <li><b>Apply reaction template</b>: select starting material and product, pick a type. Chemable draws the arrow with
                the reagents and fills a new table.</li>
            <li><b>Reaction graph</b> shows all tables of the project as a network of compounds and reactions. Click to open.</li></ul>`,
        img: "graph.webp",
    },
    {
        id: "3d", title: "3D, orbitals and calculations", where: "3D in the tools · Data → Molecule data, Orbitals (EHT) · File → .xyz",
        body: `<ul>
            <li><b>3D</b> (cube in the tools): <b>Rotate</b> turns a structure in 3D, <b>Align</b> puts a bond onto the y-axis.</li>
            <li><b>3D view</b> builds a force-field geometry; use it back on the canvas.</li>
            <li><b>Cube</b> shows cube files and molecular orbitals in several panels; export PNG or project them onto the canvas.</li>
            <li><b>Data → Orbitals (EHT)</b> calculates the orbitals of a structure by extended Hückel: levels, HOMO, LUMO and type.
                Click one to see its shape. Metal complexes need an <b>XYZ file</b>. Good for shapes and order, not for exact energies.</li>
            <li><b>Molecule Data</b> collects ORCA outputs and cube files per species: energies, NMR shifts and EPR parameters
                with simulated spectra.</li>
            <li><b>File → Import / Export → .xyz</b> for coordinates.</li></ul>`,
        img: "view3d.webp",
    },
    {
        id: "office", title: "Word, LibreOffice, ONLYOFFICE", where: "File → Office integration…",
        body: `<p>Install the add-in once. Then copy a structure (${k("Ctrl+C")} or <b>Edit → Copy for Word</b>),
               paste it with ${k("Ctrl+V")} and double-click it later to edit it in Chemable. ${k("Ctrl+S")} updates the document.</p>
               <p><b>Edit → Copy as SVG</b> gives a vector graphic for Office 365, LibreOffice or Inkscape.</p>
               <p><b>Compound numbers:</b> Structures → <b>Copy list</b> copies all named compounds with structure, formula and M.
               Experimental in Word: the <b>Chemable</b> tab inserts a compound number as a field; <b>Update numbers</b> sets
               all of them to the current names, also after renaming in Chemable.</p>`,
        img: "office.webp",
    },
    {
        id: "files", title: "Files, import and export", where: "File menu",
        body: `<ul>
            <li><b>Open…</b> drawings (.chem), ChemDraw (.cdxml) and Chemable SVGs. <b>Save</b> / <b>Save As…</b></li>
            <li><b>Export → SVG / PNG</b> for posters and slides.</li>
            <li><b>Import → SMILES…</b> (also shows the SMILES of the drawing) and <b>.xyz</b>.</li></ul>`,
        img: "files.webp",
    },
    {
        id: "view", title: "Styles and view", where: "Edit → Styles… · View menu",
        body: `<ul>
            <li><b>Edit → Styles…</b>: font, sizes, line widths and colors for the document or the selection.</li>
            <li><b>View</b>: side panel, <b>Hydrogens</b> on heteroatoms (OH, NH<sub>2</sub>), valence <b>Warnings</b>, <b>Grid</b>,
                <b>IUPAC names</b>, <b>Stereo labels</b> and the interface size.</li>
            <li><b>Help → Check for updates…</b></li></ul>`,
        img: "styles.webp",
    },
    {
        id: "cli", title: "Command line and AI", where: "Terminal: chemable --scheme-help",
        body: `<p>Chemable draws structures and reaction schemes from a short YAML (or JSON) description: compounds as SMILES or by name,
               <b>+</b>, and arrows with text above and below. The result is a PNG or SVG (editable later, like a copied structure)
               or a .chem drawing.</p>
               <pre style="background:#f6f7f9;border-radius:6px;padding:8px 10px;font-size:12px;white-space:pre-wrap;">chemable --scheme reaction.yaml --out reaction.png

items:
  - smiles: CC(=O)c1ccccc1
    name: Acetophenone
  - arrow: forward
    above: NaBH4
    below: MeOH, 0 °C
  - smiles: CC(O)c1ccccc1
    name: 1-Phenylethanol</pre>
               <ul><li>Works while Chemable is open and uses your saved style.</li>
               <li>AI assistants with a terminal: ask them to read <b>chemable --scheme-help</b> first; it describes the format and
                   reports formula and molar mass of each compound, so mistakes in SMILES show up.</li>
               <li>Call the program file itself: on Linux the AppImage (e.g. ~/Applications/Chemable-1.3.2.AppImage),
                   on Windows Chemable.exe in the install folder.</li></ul>`,
    },
];

const CSS = `
#chem-help-guide { position:fixed; inset:0; z-index:2960; background:rgba(40,44,52,0.35); display:flex; align-items:center; justify-content:center; }
#chem-help-guide .hg-box { display:flex; width:min(1000px, calc(100vw - 40px)); height:min(700px, calc(100vh - 40px)); background:#fff;
  border-radius:12px; box-shadow:0 12px 44px rgba(0,0,0,0.28); overflow:hidden; font:13px sans-serif; color:#222; }
#chem-help-guide nav { width:220px; flex:none; background:#f6f7f9; border-right:1px solid #e6e8ec; padding:14px 8px; overflow:auto; }
#chem-help-guide nav .hg-head { font-weight:700; font-size:15px; padding:2px 10px 10px; }
#chem-help-guide nav button { display:block; width:100%; text-align:left; border:0; background:none; padding:7px 10px; border-radius:6px;
  font:13px sans-serif; color:#333; cursor:pointer; }
#chem-help-guide nav button:hover { background:#eceef2; }
#chem-help-guide nav button.on { background:#e3e7ff; color:#3d34c9; font-weight:600; }
#chem-help-guide main { flex:1; display:flex; flex-direction:column; min-width:0; }
#chem-help-guide .hg-scroll { flex:1; overflow:auto; padding:20px 26px 10px; }
#chem-help-guide h2 { margin:0; font-size:18px; }
#chem-help-guide .hg-where { display:inline-block; margin:6px 0 10px; padding:3px 9px; border-radius:12px; background:#f0f2f6; color:#555; font-size:12px; }
#chem-help-guide p, #chem-help-guide ul { margin:0 0 8px; line-height:1.5; max-width:720px; }
#chem-help-guide ul { padding-left:18px; }
#chem-help-guide li { margin-bottom:3px; }
#chem-help-guide kbd { font:11px sans-serif; padding:1px 5px; border:1px solid #ccd; border-bottom-width:2px; border-radius:4px; background:#fafafa; }
#chem-help-guide .hg-pic { position:relative; display:inline-block; margin-top:8px; max-width:100%; }
#chem-help-guide .hg-pic img { display:block; max-width:100%; max-height:430px; border:1px solid #e3e5ea; border-radius:8px; cursor:zoom-in; }
#chem-help-guide .hg-mark { position:absolute; width:22px; height:22px; margin:-11px 0 0 -11px; border-radius:50%; background:#4f46e5; color:#fff;
  font:bold 12px/22px sans-serif; text-align:center; box-shadow:0 0 0 3px #fff, 0 2px 6px rgba(0,0,0,0.3); }
#chem-help-guide ol.hg-legend { margin:10px 0 0; padding-left:0; list-style:none; }
#chem-help-guide ol.hg-legend li { display:flex; gap:8px; align-items:center; }
#chem-help-guide ol.hg-legend span { flex:none; width:18px; height:18px; border-radius:50%; background:#4f46e5; color:#fff; font:bold 11px/18px sans-serif; text-align:center; }
#chem-help-guide footer { display:flex; align-items:center; gap:8px; padding:10px 26px 12px; border-top:1px solid #eee; }
#chem-help-guide footer button { padding:5px 14px; border:1px solid #ccc; border-radius:6px; background:#fff; cursor:pointer; font:13px sans-serif; }
#chem-help-guide footer button.hg-primary { background:#4f46e5; border-color:#4f46e5; color:#fff; }
#chem-help-guide footer button:disabled { opacity:0.4; cursor:default; }
#chem-help-zoom { position:fixed; inset:0; z-index:2970; background:rgba(20,22,28,0.75); display:flex; align-items:center; justify-content:center; cursor:zoom-out; }
#chem-help-zoom img { max-width:calc(100vw - 40px); max-height:calc(100vh - 40px); border-radius:8px; background:#fff; }
#chem-help-hint { position:fixed; z-index:2940; width:300px; padding:14px 16px 12px; background:#fff; border-radius:10px;
  box-shadow:0 10px 36px rgba(0,0,0,0.25); font:13px sans-serif; color:#222; line-height:1.45; }
#chem-help-hint .hh-arrow { position:absolute; width:14px; height:14px; background:#fff; transform:rotate(45deg); margin-left:-7px; }
#chem-help-hint button { padding:5px 12px; border:1px solid #ccc; border-radius:6px; background:#fff; cursor:pointer; font:13px sans-serif; }
#chem-help-hint button.hh-primary { background:#4f46e5; border-color:#4f46e5; color:#fff; }
.chem-help-pulse { position:relative; }
.chem-help-pulse::after { content:""; position:absolute; inset:-3px; border-radius:8px; pointer-events:none;
  box-shadow:0 0 0 0 rgba(79,70,229,0.6); animation:chem-help-pulse 1.6s ease-out infinite; }
@keyframes chem-help-pulse { 0% { box-shadow:0 0 0 0 rgba(79,70,229,0.55); } 100% { box-shadow:0 0 0 12px rgba(79,70,229,0); } }
`;

function addCss() {
    if (document.getElementById("chem-help-css")) return;
    const st = document.createElement("style");
    st.id = "chem-help-css"; st.textContent = CSS;
    document.head.appendChild(st);
}

function zoom(src: string) {
    const z = document.createElement("div");
    z.id = "chem-help-zoom";
    const img = document.createElement("img"); img.src = src;
    z.appendChild(img);
    z.onclick = () => z.remove();
    document.body.appendChild(z);
}

export function openHelpGuide(startId?: string) {
    addCss();
    closeHelpHint(true);
    document.getElementById("chem-help-guide")?.remove();
    const back = document.createElement("div");
    back.id = "chem-help-guide";
    const box = document.createElement("div");
    box.className = "hg-box";
    const nav = document.createElement("nav");
    nav.innerHTML = `<div class="hg-head">Chemable guide</div>`;
    const main = document.createElement("main");
    const scroll = document.createElement("div"); scroll.className = "hg-scroll";
    const foot = document.createElement("footer");
    foot.innerHTML = `<button data-go="-1">← Back</button><button class="hg-primary" data-go="1">Next →</button>` +
                     `<span style="flex:1"></span><span style="color:#999;font-size:12px;">F1 opens this guide</span><button data-close>Close</button>`;
    main.append(scroll, foot);
    box.append(nav, main);
    back.appendChild(box);
    document.body.appendChild(back);

    let cur = Math.max(0, SECTIONS.findIndex(s => s.id === startId));
    const navBtns = SECTIONS.map((s, i) => {
        const b = document.createElement("button");
        b.textContent = s.title;
        b.onclick = () => show(i);
        nav.appendChild(b);
        return b;
    });
    const [prev, next] = [...foot.querySelectorAll<HTMLButtonElement>("[data-go]")];

    function show(i: number) {
        cur = Math.max(0, Math.min(SECTIONS.length - 1, i));
        const s = SECTIONS[cur];
        navBtns.forEach((b, j) => b.classList.toggle("on", j === cur));
        const marks = (s.marks ?? []).map(([x, y], j) => `<div class="hg-mark" style="left:${x}%;top:${y}%">${j + 1}</div>`).join("");
        const legend = s.marks ? `<ol class="hg-legend">${s.marks.map(([, , t], j) => `<li><span>${j + 1}</span>${t}</li>`).join("")}</ol>` : "";
        scroll.innerHTML = `<h2>${s.title}</h2><div class="hg-where">Where: ${s.where}</div>${s.body}` +
            (s.img ? `<div class="hg-pic"><img src="${IMG + s.img}" alt="">${marks}</div>` : "") + legend;
        scroll.querySelector("img")?.addEventListener("click", e => zoom((e.target as HTMLImageElement).src));
        scroll.scrollTop = 0;
        prev.disabled = cur === 0;
        next.textContent = cur === SECTIONS.length - 1 ? "Done" : "Next →";
    }
    const shut = () => { back.remove(); removeEventListener("keydown", onKey, true); };
    prev.onclick = () => show(cur - 1);
    next.onclick = () => cur === SECTIONS.length - 1 ? shut() : show(cur + 1);
    (foot.querySelector("[data-close]") as HTMLButtonElement).onclick = shut;
    back.addEventListener("mousedown", e => { if (e.target === back) shut(); });
    const onKey = (e: KeyboardEvent) => {
        if (document.getElementById("chem-help-zoom")) {
            if (e.key === "Escape") { e.stopPropagation(); document.getElementById("chem-help-zoom")?.remove(); }
            return;
        }
        if (e.key === "Escape") shut();
        else if (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "PageDown") show(cur + 1);
        else if (e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "PageUp") show(cur - 1);
        else return;
        e.preventDefault(); e.stopPropagation();
    };
    addEventListener("keydown", onKey, true);
    show(cur);
}

// ---------------------------------------------------------------- Hinweis beim ersten Start
const helpButton = () => document.getElementById("menu-help");

export function closeHelpHint(seen: boolean) {
    document.getElementById("chem-help-hint")?.remove();
    helpButton()?.classList.remove("chem-help-pulse");
    removeEventListener("resize", placeHint);
    if (seen) localStorage.setItem(HINT_KEY, "1");
}

function placeHint() {
    const hint = document.getElementById("chem-help-hint"), btn = helpButton();
    if (!hint || !btn) return;
    const r = btn.getBoundingClientRect(), hr = hint.getBoundingClientRect();
    const below = r.top + r.height / 2 < innerHeight / 2;
    const cx = r.left + r.width / 2;
    const left = Math.max(8, Math.min(innerWidth - hr.width - 8, cx - 40));
    hint.style.left = left + "px";
    hint.style.top = (below ? r.bottom + 12 : r.top - hr.height - 12) + "px";
    const arrow = hint.querySelector(".hh-arrow") as HTMLElement;
    arrow.style.left = Math.max(14, Math.min(hr.width - 14, cx - left)) + "px";
    arrow.style.top = below ? "-7px" : "";
    arrow.style.bottom = below ? "" : "-7px";
}

export function showHelpHint(force = false) {
    if (!force && localStorage.getItem(HINT_KEY) === "1") return;
    const btn = helpButton();
    if (!btn || !btn.offsetParent) return;
    addCss();
    document.getElementById("chem-help-hint")?.remove();
    const hint = document.createElement("div");
    hint.id = "chem-help-hint";
    hint.innerHTML = `<div class="hh-arrow"></div>
        <div style="font-weight:700;font-size:14px;">New to Chemable?</div>
        <div style="color:#555;margin:4px 0 12px;"><b>Help → Feature guide</b> shows what Chemable can do and where to find it. Anytime with ${k("F1")}.</div>
        <div style="display:flex;justify-content:flex-end;gap:8px;"><button data-later>Later</button><button class="hh-primary" data-show>Show guide</button></div>`;
    document.body.appendChild(hint);
    (hint.querySelector("kbd") as HTMLElement).style.cssText = "font:11px sans-serif;padding:1px 5px;border:1px solid #ccd;border-bottom-width:2px;border-radius:4px;background:#fafafa;";
    (hint.querySelector("[data-later]") as HTMLButtonElement).onclick = () => closeHelpHint(true);
    (hint.querySelector("[data-show]") as HTMLButtonElement).onclick = () => openHelpGuide();
    btn.classList.add("chem-help-pulse");
    placeHint();
    addEventListener("resize", placeHint);
}

export function initHelpGuide(opts: { firstStartHint: boolean }) {
    document.getElementById("btn-help-guide")?.addEventListener("click", () => openHelpGuide());
    helpButton()?.addEventListener("mouseenter", () => { if (document.getElementById("chem-help-hint")) placeHint(); });
    addEventListener("keydown", e => {
        if (e.key !== "F1" || e.ctrlKey || e.altKey || e.metaKey) return;
        e.preventDefault();
        if (!document.getElementById("chem-help-guide")) openHelpGuide();
    });
    // nach dem Andocken der Leisten, damit der Hinweis am richtigen Platz sitzt
    if (opts.firstStartHint) setTimeout(() => showHelpHint(), 1200);
}
