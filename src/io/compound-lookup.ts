// src/io/compound-lookup.ts
// Molmasse für Namen, die weder gezeichnet noch in der Reagenzienliste stehen:
// KnowItAll-Datenbank (offline, Name → SMILES → RDKit) und danach PubChem (online).
import { loadKnowItAll, knowItAllSize, kiaLookup, kiaSmilesFor } from "../chemistry/knowitall-db";
import { moleculeInfo } from "../chemistry/rdkit-3d";

export interface Lookup { M: number; formula?: string; from: string }
// "C7H14O2" → "C₇H₁₄O₂" wie bei gezeichneten Strukturen
const sub = (f?: string) => f?.replace(/\d/g, d => "₀₁₂₃₄₅₆₇₈₉"[+d]);

export async function lookupMolar(name: string): Promise<Lookup | null> {
    const q = name.trim();
    if (!q) return null;
    await loadKnowItAll();
    const smi = kiaSmilesFor(q);
    if (smi) {
        try { const i = await moleculeInfo(smi); return { M: i.mw, formula: sub(i.formula), from: "KnowItAll" }; }
        catch { /* weiter mit PubChem */ }
    }
    try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(q)}/property/MolecularFormula,MolecularWeight/JSON`, { signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) return null;
        const p = (await res.json())?.PropertyTable?.Properties?.[0];
        const M = parseFloat(p?.MolecularWeight);
        return Number.isFinite(M) ? { M, formula: sub(p.MolecularFormula), from: "PubChem" } : null;
    } catch { return null; }
}

// Name einer gezeichneten Struktur aus KnowItAll (SMILES so wie gezeichnet oder RDKit-kanonisch)
export async function knownNameFor(smiles: string): Promise<string | null> {
    await loadKnowItAll();
    if (!knowItAllSize() || !smiles) return null;
    const hit = kiaLookup(smiles);
    if (hit) return hit.name;
    try { return kiaLookup((await moleculeInfo(smiles)).smiles)?.name ?? null; } catch { return null; }
}

// Gebräuchlicher Name einer Struktur bei PubChem ("Title"), nur kurze Namen (sonst kommt oft ein IUPAC-Name)
export async function pubchemNameFor(smiles: string): Promise<string | null> {
    if (!smiles || smiles.includes("*")) return null;
    try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch("https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/property/Title/JSON", {
            method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: "smiles=" + encodeURIComponent(smiles), signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) return null;
        const t: string | undefined = (await res.json())?.PropertyTable?.Properties?.[0]?.Title;
        return t && t.length <= 32 ? t : null;
    } catch { return null; }
}
