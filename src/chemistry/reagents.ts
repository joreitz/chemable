// src/chemistry/reagents.ts
// Kleine Liste gängiger Lösungsmittel und Reagenzien, die man selten zeichnet:
// liefert M (g/mol) und – für Flüssigkeiten – die Dichte ρ (g/mL). Gezeichnete Strukturen haben Vorrang.
export interface Reagent { name: string; aliases?: string[]; M: number; rho?: number; solvent?: boolean }

export const REAGENTS: Reagent[] = [
    // Lösungsmittel
    { name: "THF", aliases: ["tetrahydrofuran"], M: 72.11, rho: 0.889 },
    { name: "Et2O", aliases: ["diethyl ether", "ether", "diethylether"], M: 74.12, rho: 0.713 },
    { name: "DCM", aliases: ["CH2Cl2", "dichloromethane", "dichlormethan"], M: 84.93, rho: 1.326 },
    { name: "CHCl3", aliases: ["chloroform"], M: 119.38, rho: 1.48 },
    { name: "MeOH", aliases: ["methanol"], M: 32.04, rho: 0.792 },
    { name: "EtOH", aliases: ["ethanol"], M: 46.07, rho: 0.789 },
    { name: "iPrOH", aliases: ["isopropanol", "2-propanol", "IPA"], M: 60.10, rho: 0.786 },
    { name: "MeCN", aliases: ["acetonitrile", "CH3CN"], M: 41.05, rho: 0.786 },
    { name: "DMF", M: 73.09, rho: 0.944 },
    { name: "DMSO", M: 78.13, rho: 1.100 },
    { name: "Toluene", aliases: ["toluol", "PhMe"], M: 92.14, rho: 0.867 },
    { name: "Benzene", aliases: ["benzol"], M: 78.11, rho: 0.876 },
    { name: "Hexane", aliases: ["hexanes", "n-hexane", "hexan"], M: 86.18, rho: 0.659 },
    { name: "Pentane", aliases: ["n-pentane", "pentan"], M: 72.15, rho: 0.626 },
    { name: "EtOAc", aliases: ["ethyl acetate", "ethylacetat"], M: 88.11, rho: 0.902 },
    { name: "Acetone", aliases: ["aceton"], M: 58.08, rho: 0.784 },
    { name: "1,4-Dioxane", aliases: ["dioxane", "dioxan"], M: 88.11, rho: 1.033 },
    { name: "DME", aliases: ["dimethoxyethane"], M: 90.12, rho: 0.868 },
    { name: "NMP", M: 99.13, rho: 1.028 },
    { name: "H2O", aliases: ["water", "wasser"], M: 18.02, rho: 1.000 },
    { name: "AcOH", aliases: ["acetic acid", "essigsäure"], M: 60.05, rho: 1.049 },
    { name: "TFA", aliases: ["trifluoroacetic acid"], M: 114.02, rho: 1.489 },
    // Basen
    { name: "Pyridine", aliases: ["pyridin", "py"], M: 79.10, rho: 0.982 },
    { name: "Et3N", aliases: ["NEt3", "TEA", "triethylamine"], M: 101.19, rho: 0.726 },
    { name: "DIPEA", aliases: ["Hünig's base", "iPr2NEt"], M: 129.25, rho: 0.742 },
    { name: "2,6-Lutidine", aliases: ["lutidine"], M: 107.15, rho: 0.920 },
    { name: "DBU", M: 152.24, rho: 1.018 },
    { name: "TMEDA", M: 116.21, rho: 0.775 },
    { name: "DMAP", M: 122.17 },
    { name: "Imidazole", aliases: ["imidazol"], M: 68.08 },
    { name: "K2CO3", M: 138.21 },
    { name: "Cs2CO3", M: 325.82 },
    { name: "NaHCO3", M: 84.01 },
    { name: "NaOH", M: 40.00 },
    { name: "NaH", M: 24.00 },
    // Metallorganik / Reduktionsmittel (Lösungen: c in der Tabelle eintragen)
    { name: "n-BuLi", aliases: ["nBuLi", "BuLi"], M: 64.06 },
    { name: "t-BuLi", aliases: ["tBuLi"], M: 64.06 },
    { name: "LDA", M: 107.12 },
    { name: "LiAlH4", aliases: ["LAH"], M: 37.95 },
    { name: "NaBH4", M: 37.83 },
    { name: "DIBAL-H", aliases: ["DIBAL", "DIBALH"], M: 142.22, rho: 0.798 },
    // Schutzgruppen & Kupplung
    { name: "TBSCl", aliases: ["TBDMSCl"], M: 150.72 },
    { name: "TBSOTf", aliases: ["TBDMSOTf"], M: 264.34, rho: 1.151 },
    { name: "TMSCl", M: 108.64, rho: 0.856 },
    { name: "TBAF", M: 261.46 },
    { name: "MsCl", M: 114.55, rho: 1.480 },
    { name: "TsCl", M: 190.65 },
    { name: "Boc2O", aliases: ["Boc anhydride"], M: 218.25, rho: 0.950 },
    { name: "B2pin2", aliases: ["bis(pinacolato)diboron"], M: 253.94 },
    { name: "Pinacol", M: 118.17 },
    { name: "PPh3", aliases: ["triphenylphosphine"], M: 262.29 },
    { name: "Pd(PPh3)4", M: 1155.58 },
    { name: "Pd(OAc)2", M: 224.51 },
    { name: "CuI", M: 190.45 },
    { name: "mCPBA", M: 172.57 },
    { name: "DMP", aliases: ["Dess-Martin periodinane"], M: 424.14 },
    { name: "NBS", M: 178.99 },
    { name: "I2", aliases: ["iodine"], M: 253.81 },
    { name: "HCl", M: 36.46 },
];

// Typische Reaktionslösungsmittel (Autodetect: "THF (0.2 M)" ist eine Reaktionskonzentration)
const SOLVENTS = ["THF", "Et2O", "DCM", "CHCl3", "MeOH", "EtOH", "iPrOH", "MeCN", "DMF", "DMSO", "Toluene", "Benzene",
                  "Hexane", "Pentane", "EtOAc", "Acetone", "1,4-Dioxane", "DME", "NMP", "H2O"];
for (const r of REAGENTS) if (SOLVENTS.includes(r.name)) r.solvent = true;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const byName = new Map<string, Reagent>();
for (const r of REAGENTS) for (const n of [r.name, ...(r.aliases ?? [])]) byName.set(norm(n), r);
export const findReagent = (name: string): Reagent | undefined => byName.get(norm(name));
