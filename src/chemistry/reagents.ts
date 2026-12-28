// src/chemistry/reagents.ts
import { parseLabel, massOf, hill } from "./formula";
// Kleine Liste gängiger Lösungsmittel und Reagenzien, die man selten zeichnet:
// liefert M (g/mol) und – für Flüssigkeiten – die Dichte ρ (g/mL). Gezeichnete Strukturen haben Vorrang.
export interface Reagent { name: string; aliases?: string[]; M: number; rho?: number; solvent?: boolean; formula?: string }

export const REAGENTS: Reagent[] = [
    // Lösungsmittel
    { name: "THF", aliases: ["tetrahydrofuran"], M: 72.11, rho: 0.889, formula: "C4H8O" },
    { name: "Et2O", aliases: ["diethyl ether", "ether", "diethylether"], M: 74.12, rho: 0.713 },
    { name: "DCM", aliases: ["CH2Cl2", "dichloromethane", "dichlormethan"], M: 84.93, rho: 1.326 },
    { name: "CHCl3", aliases: ["chloroform"], M: 119.38, rho: 1.48 },
    { name: "MeOH", aliases: ["methanol"], M: 32.04, rho: 0.792 },
    { name: "EtOH", aliases: ["ethanol"], M: 46.07, rho: 0.789 },
    { name: "iPrOH", aliases: ["isopropanol", "2-propanol", "IPA"], M: 60.10, rho: 0.786 },
    { name: "MeCN", aliases: ["acetonitrile", "CH3CN"], M: 41.05, rho: 0.786 },
    { name: "DMF", M: 73.09, rho: 0.944, formula: "C3H7NO" },
    { name: "DMSO", M: 78.13, rho: 1.100, formula: "C2H6OS" },
    { name: "Toluene", aliases: ["toluol", "PhMe"], M: 92.14, rho: 0.867 },
    { name: "Benzene", aliases: ["benzol"], M: 78.11, rho: 0.876, formula: "C6H6" },
    { name: "Hexane", aliases: ["hexanes", "n-hexane", "hexan"], M: 86.18, rho: 0.659, formula: "C6H14" },
    { name: "Pentane", aliases: ["n-pentane", "pentan"], M: 72.15, rho: 0.626, formula: "C5H12" },
    { name: "EtOAc", aliases: ["ethyl acetate", "ethylacetat"], M: 88.11, rho: 0.902 },
    { name: "Acetone", aliases: ["aceton"], M: 58.08, rho: 0.784, formula: "C3H6O" },
    { name: "1,4-Dioxane", aliases: ["dioxane", "dioxan"], M: 88.11, rho: 1.033, formula: "C4H8O2" },
    { name: "DME", aliases: ["dimethoxyethane"], M: 90.12, rho: 0.868, formula: "C4H10O2" },
    { name: "NMP", M: 99.13, rho: 1.028, formula: "C5H9NO" },
    { name: "H2O", aliases: ["water", "wasser"], M: 18.02, rho: 1.000 },
    { name: "AcOH", aliases: ["acetic acid", "essigsäure"], M: 60.05, rho: 1.049 },
    { name: "TFA", aliases: ["trifluoroacetic acid"], M: 114.02, rho: 1.489, formula: "C2HF3O2" },
    // Basen
    { name: "Pyridine", aliases: ["pyridin", "py"], M: 79.10, rho: 0.982, formula: "C5H5N" },
    { name: "Et3N", aliases: ["NEt3", "TEA", "triethylamine"], M: 101.19, rho: 0.726 },
    { name: "DIPEA", aliases: ["Hünig's base", "iPr2NEt"], M: 129.25, rho: 0.742 },
    { name: "2,6-Lutidine", aliases: ["lutidine"], M: 107.15, rho: 0.920, formula: "C7H9N" },
    { name: "DBU", M: 152.24, rho: 1.018, formula: "C9H16N2" },
    { name: "TMEDA", M: 116.21, rho: 0.775, formula: "C6H16N2" },
    { name: "DMAP", M: 122.17, formula: "C7H10N2" },
    { name: "Imidazole", aliases: ["imidazol"], M: 68.08, formula: "C3H4N2" },
    { name: "K2CO3", M: 138.21 },
    { name: "Cs2CO3", M: 325.82 },
    { name: "NaHCO3", M: 84.01 },
    { name: "NaOH", M: 40.00 },
    { name: "NaH", M: 24.00 },
    // Metallorganik / Reduktionsmittel (Lösungen: c in der Tabelle eintragen)
    { name: "n-BuLi", aliases: ["nBuLi", "BuLi"], M: 64.06 },
    { name: "t-BuLi", aliases: ["tBuLi"], M: 64.06 },
    { name: "LDA", M: 107.12, formula: "C6H14LiN" },
    { name: "LiAlH4", aliases: ["LAH"], M: 37.95 },
    { name: "NaBH4", M: 37.83 },
    { name: "DIBAL-H", aliases: ["DIBAL", "DIBALH"], M: 142.22, rho: 0.798, formula: "C8H19Al" },
    // Schutzgruppen & Kupplung
    { name: "TBSCl", aliases: ["TBDMSCl"], M: 150.72 },
    { name: "TBSOTf", aliases: ["TBDMSOTf"], M: 264.34, rho: 1.151 },
    { name: "TMSCl", M: 108.64, rho: 0.856 },
    { name: "TBAF", M: 261.46, formula: "C16H36FN" },
    { name: "MsCl", M: 114.55, rho: 1.480 },
    { name: "TsCl", M: 190.65 },
    { name: "Boc2O", aliases: ["Boc anhydride"], M: 218.25, rho: 0.950 },
    { name: "B2pin2", aliases: ["bis(pinacolato)diboron"], M: 253.94 },
    { name: "Pinacol", M: 118.17, formula: "C6H14O2" },
    { name: "PPh3", aliases: ["triphenylphosphine"], M: 262.29 },
    { name: "Pd(PPh3)4", M: 1155.58 },
    { name: "Pd(OAc)2", M: 224.51 },
    { name: "CuI", M: 190.45 },
    { name: "mCPBA", M: 172.57, formula: "C7H5ClO3" },
    { name: "DMP", aliases: ["Dess-Martin periodinane"], M: 424.14, formula: "C13H13IO8" },
    { name: "NBS", M: 177.98, formula: "C4H4BrNO2" },
    { name: "I2", aliases: ["iodine"], M: 253.81 },
    { name: "HCl", M: 36.46 },
    // Kupplung, Aktivierung
    { name: "DCC", aliases: ["dicyclohexylcarbodiimide"], M: 206.33, formula: "C13H22N2" },
    { name: "EDC", aliases: ["EDCI"], M: 155.24, rho: 0.877, formula: "C8H17N3" },
    { name: "EDC·HCl", aliases: ["EDCI·HCl"], M: 191.70, formula: "C8H18ClN3" },
    { name: "HATU", M: 380.23, formula: "C10H15F6N6OP" },
    { name: "HOBt", M: 135.13, formula: "C6H5N3O" },
    { name: "HOBt·H2O", M: 153.14, formula: "C6H7N3O2" },
    { name: "CDI", aliases: ["carbonyldiimidazole"], M: 162.15, formula: "C7H6N4O" },
    { name: "DEAD", M: 174.15, rho: 1.106, formula: "C6H10N2O4" },
    { name: "DIAD", M: 202.21, rho: 1.027, formula: "C8H14N2O4" },
    { name: "Ac2O", aliases: ["acetic anhydride"], M: 102.09, rho: 1.082 },
    { name: "Tf2O", aliases: ["triflic anhydride"], M: 282.13, rho: 1.677 },
    { name: "TESCl", M: 150.72, rho: 0.898 },
    { name: "TIPSCl", M: 192.81, rho: 0.901 },
    { name: "TMSCHN2", M: 114.22 },
    { name: "KOCN", aliases: ["potassium cyanate"], M: 81.12 },
    { name: "CBr4", M: 331.63 },
    // Basen, Säuren
    { name: "KOtBu", aliases: ["tBuOK", "potassium tert-butoxide"], M: 112.21 },
    { name: "KHMDS", M: 199.48, formula: "C6H18KNSi2" },
    { name: "NaHMDS", M: 183.37, formula: "C6H18NNaSi2" },
    { name: "LiHMDS", aliases: ["LHMDS"], M: 167.33, formula: "C6H18LiNSi2" },
    { name: "CSA", aliases: ["camphorsulfonic acid"], M: 232.30, formula: "C10H16O4S" },
    { name: "PPTS", M: 251.30, formula: "C12H13NO3S" },
    { name: "TsOH", aliases: ["pTsOH", "p-TsOH"], M: 172.20 },
    { name: "TsOH·H2O", aliases: ["pTsOH·H2O", "p-TsOH·H2O"], M: 190.22, formula: "C7H10O4S" },
    { name: "HMPA", M: 179.20, rho: 1.03, formula: "C6H18N3OP" },
    { name: "DMPU", M: 128.17, rho: 1.06, formula: "C6H12N2O" },
    { name: "Et3N·3HF", M: 161.21, rho: 0.989, formula: "C6H18F3N" },
    // Oxidation, Halogenierung
    { name: "NCS", M: 133.53, formula: "C4H4ClNO2" },
    { name: "NIS", M: 224.98, formula: "C4H4INO2" },
    { name: "PCC", M: 215.56, formula: "C5H6ClCrNO3" },
    { name: "PDC", M: 376.20, formula: "C10H12Cr2N2O7" },
    { name: "DDQ", M: 227.00, formula: "C8Cl2N2O2" },
    { name: "IBX", M: 280.02, formula: "C7H5IO4" },
    { name: "TEMPO", M: 156.25, formula: "C9H18NO" },
    { name: "BAIB", aliases: ["PIDA", "PhI(OAc)2"], M: 322.10 },
    { name: "NMO", M: 117.15, formula: "C5H11NO2" },
    { name: "TPAP", M: 351.43, formula: "C12H28NO4Ru" },
    { name: "OsO4", M: 254.23 },
    { name: "K2OsO4·2H2O", aliases: ["K2OsO4"], M: 368.45, formula: "H4K2O6Os" },
    { name: "NaIO4", M: 213.89 },
    // Reduktion, Metallorganik
    { name: "Bu3SnH", aliases: ["nBu3SnH", "tributyltin hydride"], M: 291.06, rho: 1.082 },
    { name: "NaBH(OAc)3", aliases: ["STAB"], M: 211.94 },
    { name: "NaBH3CN", aliases: ["NaCNBH3"], M: 62.84 },
    { name: "L-Selectride", M: 190.15, formula: "C12H28BLi" },
    { name: "9-BBN", M: 122.02, formula: "C8H15B" },
    { name: "BH3·THF", M: 85.94, formula: "C4H11BO" },
    { name: "Et2Zn", M: 123.50, rho: 1.205 },
    { name: "Cp2ZrCl2", M: 292.32 },
    { name: "AIBN", M: 164.21, formula: "C8H12N4" },
    { name: "Pd2(dba)3", M: 915.72, formula: "C51H42O3Pd2" },
    { name: "Grubbs II", aliases: ["Grubbs-II", "Grubbs 2nd generation", "G-II"], M: 848.97, formula: "C46H65Cl2N2PRu" },
    { name: "Grubbs I", aliases: ["Grubbs-I", "G-I"], M: 822.96, formula: "C43H72Cl2P2Ru" },
    { name: "Hoveyda-Grubbs II", aliases: ["HG-II"], M: 626.62, formula: "C31H38Cl2N2ORu" },
    // Aufarbeitung
    { name: "Na2SO4", M: 142.04 },
    { name: "MgSO4", M: 120.37 },
    { name: "NH4Cl", M: 53.49 },
];

// Typische Reaktionslösungsmittel (Autodetect: "THF (0.2 M)" ist eine Reaktionskonzentration)
const SOLVENTS = ["THF", "Et2O", "DCM", "CHCl3", "MeOH", "EtOH", "iPrOH", "MeCN", "DMF", "DMSO", "Toluene", "Benzene",
                  "Hexane", "Pentane", "EtOAc", "Acetone", "1,4-Dioxane", "DME", "NMP", "H2O"];
for (const r of REAGENTS) if (SOLVENTS.includes(r.name)) r.solvent = true;

// Groß/Klein, Leerzeichen, Bindestriche und die Schreibweise des Addukt-Punkts (· * • .) egal: "t-BuLi" = "tBuLi"
const norm = (s: string) => s.trim().toLowerCase().replace(/[\s\-–]+/g, "").replace(/(?<=\D)[*•.](?=\d*[a-z])/g, "·");
const byName = new Map<string, Reagent>();
for (const r of REAGENTS) for (const n of [r.name, ...(r.aliases ?? [])]) byName.set(norm(n), r);
export const findReagent = (name: string): Reagent | undefined => byName.get(norm(name));

// Summenformel (Hill): eingetragen, sonst aus dem Namen oder einem Alias gelesen, wenn die Masse passt (K2CO3, PPh3)
export function reagentFormula(r: Reagent): string | undefined {
    if (r.formula) { const c = parseLabel(r.formula); return c ? hill(c) : r.formula; }
    for (const n of [r.name, ...(r.aliases ?? [])]) {
        const parts = n.split(/[·•*]/).map(p => /^(\d+)(.*)$/.exec(p) ?? [p, "1", p]);
        const total: Record<string, number> = {};
        let ok = true;
        for (const [, k, body] of parts) {
            const c = parseLabel(body); if (!c) { ok = false; break; }
            for (const e in c) total[e] = (total[e] ?? 0) + c[e] * +k;
        }
        const m = ok ? massOf(total) : null;
        if (m != null && Math.abs(m - r.M) < 0.5) return hill(total);
    }
    return undefined;
}
