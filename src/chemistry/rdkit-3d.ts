// src/chemistry/rdkit-3d.ts
import { execFile } from 'child_process';
import * as util from 'util';
import * as path from 'path';
import * as fs from 'fs';

const execFileAsync = util.promisify(execFile);

// --- Python-Interpreter (python vs python3 vs py), Ergebnis cachen ---
let pythonCmdPromise: Promise<string> | null = null;

function pythonCandidates(): string[] {
    // Windows hat meist 'python'/'py', macOS/Linux meist 'python3'.
    return process.platform === "win32"
        ? ["python", "py", "python3"]
        : ["python3", "python"];
}

async function resolvePython(): Promise<string> {
    if (!pythonCmdPromise) {
        pythonCmdPromise = (async () => {
            for (const cmd of pythonCandidates()) {
                try {
                    await execFileAsync(cmd, ["--version"]);
                    return cmd; // erster, der antwortet, gewinnt
                } catch { /* nächsten probieren */ }
            }
            // Nichts gefunden -> Default zurückgeben, damit der echte Aufruf
            // einen Fehler wirft statt schon hier zu krepieren.
            return process.platform === "win32" ? "python" : "python3";
        })();
    }
    return pythonCmdPromise;
}

//     SMILES mit (), #, [], = usw. werden jetzt als Literal übergeben statt vom
//     Shell-Quoting zerlegt zu werden. ---
function bundledEngine(): string | null {
    const exe = process.platform === 'win32' ? 'engine3d.exe' : 'engine3d';
    const p = path.join(process.resourcesPath, 'external-bin', 'engine3d', exe);
    try { return fs.existsSync(p) ? p : null; } catch { return null; }
}

async function runEngine(smiles: string, mode: "2d" | "2dmol" | "3d" | "info" | "geom" | "rxn" | "retro"): Promise<string> {
    const cleanSmiles = smiles.trim().replace(/^SMILES=/i, "");
    const bundled = bundledEngine();

    const cmd  = bundled ?? await resolvePython();
    const args = bundled
        ? [cleanSmiles, mode]
        : [path.join(__dirname, '../../engine_3d.py'), cleanSmiles, mode];

    console.log(`[Engine] ${cmd}`);
    const { stdout, stderr } = await execFileAsync(cmd, args, {
        maxBuffer: 1024 * 1024 * 16,
        windowsHide: true   // verhindert Konsolen-Flackern beim Console-Build auf Windows
    });
    if (stderr && stderr.includes("ERROR")) throw new Error(stderr);
    return stdout;
}

export async function generate2DModelPython(smiles: string): Promise<string> {
    try {
        return await runEngine(smiles, "2d");
    } catch (err: any) {
        throw new Error(`Python 2D Fehler: ${err.message}`);
    }
}

// Neues 2D-Layout für eine gezeichnete Struktur (MOL-Block): Stereozentren aus den Keilen und E/Z aus der Geometrie
// bleiben erhalten. Der Block geht über eine temporäre Datei (Windows begrenzt die Länge der Kommandozeile).
export async function relayout2DFromMolBlock(molBlock: string): Promise<string> {
    return runOnFile("layout", "mol", molBlock, "2dmol");
}
let fileCount = 0;      // eigener Name je Aufruf: parallele Aufrufe in derselben Millisekunde dürfen sich keine Datei teilen
async function runOnFile(name: string, ext: string, content: string, mode: "2dmol" | "geom" | "rxn" | "retro"): Promise<string> {
    const os = require("os") as typeof import("os");
    const file = path.join(os.tmpdir(), `chemable-${name}-${process.pid}-${Date.now()}-${fileCount++}.${ext}`);
    fs.writeFileSync(file, content, "utf8");
    try { return await runEngine(file, mode); }
    finally { try { fs.unlinkSync(file); } catch { /* egal */ } }
}

// 3D-Geometrie mit allen H aus einem Molekülgraphen (engine_3d.py, build_geometry)
export interface Geometry { atoms: [el: string, x: number, y: number, z: number][]; method: string }
export async function geometryFromGraph(graph: object): Promise<Geometry> {
    try {
        const out = await runOnFile("geom", "json", JSON.stringify(graph), "geom");
        return JSON.parse(out.trim().split(/\r?\n/).pop()!);
    } catch (err: any) {
        const why = String(err.stderr || err.message).match(/ERROR: (.*)/)?.[1];
        throw new Error(why ? `No 3D geometry: ${why}` : "The 3D engine (RDKit) did not start.");
    }
}

// Gezeichnete Reaktion benennen (reaction_name.py): Anfrage und Antwort sind JSON
export async function runReactionQuery(query: object): Promise<any> {
    try {
        const out = await runOnFile("rxn", "json", JSON.stringify(query), "rxn");
        return JSON.parse(out.trim().split(/\r?\n/).pop()!);
    } catch (err: any) {
        const why = String(err.stderr || err.message).match(/ERROR: (.*)/)?.[1];
        throw new Error(why ? `No reaction search: ${why}` : "The chemistry engine (RDKit) did not start.");
    }
}

// Vorstufen zu einem gezeichneten Zielmolekül vorschlagen (retro_suggest.py): Anfrage und Antwort sind JSON
export async function runRetroQuery(query: object): Promise<any> {
    try {
        const out = await runOnFile("retro", "json", JSON.stringify(query), "retro");
        return JSON.parse(out.trim().split(/\r?\n/).pop()!);
    } catch (err: any) {
        const why = String(err.stderr || err.message).match(/ERROR: (.*)/)?.[1];
        throw new Error(why ? `No precursor search: ${why}` : "The chemistry engine (RDKit) did not start.");
    }
}

export async function generate3DModelPython(smiles: string): Promise<string> {
    try {
        return await runEngine(smiles, "3d");
    } catch (err: any) {
        console.error("[RDKit Python System-Fehler]:", err);
        throw new Error(`Python Startfehler: ${err.message}`);
    }
}
// Kanonischer SMILES, Summenformel und Molmasse (RDKit) – z. B. für Reagenzien, die nur als Text am Pfeil stehen
export interface MoleculeInfo { smiles: string; formula: string; mw: number }
export async function moleculeInfo(smiles: string): Promise<MoleculeInfo> {
    const out = await runEngine(smiles, "info");
    return JSON.parse(out.trim().split(/\r?\n/).pop()!);
}
