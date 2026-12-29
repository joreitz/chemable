// src/chemistry/iupac/templates.ts
// Ringsysteme mit festgelegter Nummerierung (Fusionsnomenklatur, beibehaltene Namen, Adamantan).
// Jede Vorlage: Name, Atome (Lokant + Element), Bindungen. Gefunden wird sie über Graph-Isomorphie
// (Elemente müssen passen); jede Isomorphie ist eine erlaubte Nummerierung.

export interface Template {
    name: string;
    atoms: { loc: string; el: string }[];
    bonds: [string, string][];
    prefixElide?: boolean;     // Name beginnt mit Ziffer (z. B. "1-benzofuran") – für die Klammerung als Substituent
}

function ring(name: string, periphery: string, interior: string, hetero: Record<string, string> = {}): Template {
    const locs = periphery.split(" ");
    const atoms = locs.map(loc => ({ loc, el: hetero[loc] ?? "C" }));
    const bonds: [string, string][] = locs.map((l, i) => [l, locs[(i + 1) % locs.length]] as [string, string]);
    for (const p of interior.split(" ").filter(Boolean)) { const [a, b] = p.split("-"); bonds.push([a, b]); }
    return { name, atoms, bonds };
}

// Kompakt: Atome "Lokant[Element]" (ohne Element = C), Bindungen "a-b". Die Lokanten stammen aus OPSIN (Fusionsnummerierung).
function t(name: string, atoms: string, bonds: string): Template {
    return {
        name,
        atoms: atoms.split(" ").map(x => { const m = x.match(/^(\d+[a-z]?'*)([A-Z][a-z]?)?$/)!; return { loc: m[1], el: m[2] ?? "C" }; }),
        bonds: bonds.split(" ").map(b => b.split("-") as [string, string]),
    };
}

const NAPH = "1 2 3 4 4a 5 6 7 8 8a", NAPH_I = "4a-8a";
const IND = "1 2 3 3a 4 5 6 7 7a", IND_I = "3a-7a";
const ANTH = "1 2 3 4 4a 10 10a 5 6 7 8 8a 9 9a", ANTH_I = "4a-9a 8a-10a";
const PHEN = "1 2 3 4 4a 4b 5 6 7 8 8a 9 10 10a", PHEN_I = "4a-10a 4b-8a";
const FLU = "1 2 3 4 4a 4b 5 6 7 8 8a 9 9a", FLU_I = "4a-9a 4b-8a";

export const TEMPLATES: Template[] = [
    ring("naphthalene", NAPH, NAPH_I),
    ring("quinoline", NAPH, NAPH_I, { "1": "N" }),
    ring("isoquinoline", NAPH, NAPH_I, { "2": "N" }),
    ring("quinazoline", NAPH, NAPH_I, { "1": "N", "3": "N" }),
    ring("quinoxaline", NAPH, NAPH_I, { "1": "N", "4": "N" }),
    ring("cinnoline", NAPH, NAPH_I, { "1": "N", "2": "N" }),
    ring("phthalazine", NAPH, NAPH_I, { "2": "N", "3": "N" }),
    ring("1,5-naphthyridine", NAPH, NAPH_I, { "1": "N", "5": "N" }),
    ring("1,8-naphthyridine", NAPH, NAPH_I, { "1": "N", "8": "N" }),
    ring("1-benzopyran", NAPH, NAPH_I, { "1": "O" }),
    ring("2-benzopyran", NAPH, NAPH_I, { "2": "O" }),
    ring("1-benzothiopyran", NAPH, NAPH_I, { "1": "S" }),
    ring("1,4-benzodioxine", NAPH, NAPH_I, { "1": "O", "4": "O" }),
    ring("1,3-benzodioxine", NAPH, NAPH_I, { "1": "O", "3": "O" }),
    ring("1,4-benzoxazine", NAPH, NAPH_I, { "1": "O", "4": "N" }),
    ring("indene", IND, IND_I),
    ring("indole", IND, IND_I, { "1": "N" }),
    ring("isoindole", IND, IND_I, { "2": "N" }),
    ring("indazole", IND, IND_I, { "1": "N", "2": "N" }),
    ring("benzimidazole", IND, IND_I, { "1": "N", "3": "N" }),
    ring("1-benzofuran", IND, IND_I, { "1": "O" }),
    ring("2-benzofuran", IND, IND_I, { "2": "O" }),
    ring("1-benzothiophene", IND, IND_I, { "1": "S" }),
    ring("2-benzothiophene", IND, IND_I, { "2": "S" }),
    ring("1,3-benzoxazole", IND, IND_I, { "1": "O", "3": "N" }),
    ring("1,2-benzoxazole", IND, IND_I, { "1": "O", "2": "N" }),
    ring("1,3-benzothiazole", IND, IND_I, { "1": "S", "3": "N" }),
    ring("1,2-benzothiazole", IND, IND_I, { "1": "S", "2": "N" }),
    ring("1,3-benzodioxole", IND, IND_I, { "1": "O", "3": "O" }),
    ring("benzotriazole", IND, IND_I, { "1": "N", "2": "N", "3": "N" }),
    ring("azulene", "1 2 3 3a 4 5 6 7 8 8a", "3a-8a"),
    ring("pentalene", "1 2 3 3a 4 5 6 6a", "3a-6a"),
    ring("anthracene", ANTH, ANTH_I),
    ring("acridine", ANTH, ANTH_I, { "10": "N" }),
    ring("xanthene", ANTH, ANTH_I, { "10": "O" }),
    ring("thioxanthene", ANTH, ANTH_I, { "10": "S" }),
    ring("phenanthrene", PHEN, PHEN_I),
    ring("phenanthridine", PHEN, PHEN_I, { "5": "N" }),
    ring("fluorene", FLU, FLU_I),
    ring("carbazole", FLU, FLU_I, { "9": "N" }),
    {
        name: "purine",
        atoms: ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(loc => ({ loc, el: ["1", "3", "7", "9"].includes(loc) ? "N" : "C" })),
        bonds: [["1", "2"], ["2", "3"], ["3", "4"], ["4", "5"], ["5", "6"], ["6", "1"], ["5", "7"], ["7", "8"], ["8", "9"], ["9", "4"]],
    },
    {
        name: "pteridine",
        atoms: ["1", "2", "3", "4", "4a", "5", "6", "7", "8", "8a"].map(loc => ({ loc, el: ["1", "3", "5", "8"].includes(loc) ? "N" : "C" })),
        bonds: [["1", "2"], ["2", "3"], ["3", "4"], ["4", "4a"], ["4a", "5"], ["5", "6"], ["6", "7"], ["7", "8"], ["8", "8a"], ["8a", "1"], ["4a", "8a"]],
    },
    {
        name: "adamantane",
        atoms: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"].map(loc => ({ loc, el: "C" })),
        bonds: [["1", "2"], ["2", "3"], ["3", "4"], ["4", "5"], ["5", "6"], ["6", "7"], ["7", "8"], ["8", "1"], ["1", "9"], ["9", "5"], ["3", "10"], ["10", "7"]],
    },
    // Steroidgerüst (Steroid-Nummerierung), Zucker-Acetale, Heterocyclen aus Wirkstoffen und Naturstoffen, PAK
    t("cyclopenta[a]phenanthrene", "1 2 3 4 5 6 7 8 14 15 16 17 13 12 11 9 10", "1-2 2-3 3-4 4-5 5-6 6-7 7-8 8-14 14-15 15-16 16-17 17-13 14-13 13-12 12-11 11-9 8-9 9-10 1-10 5-10"),
    t("furo[2,3-d][1,3]dioxole", "1O 2 3O 3a 4O 5 6 6a", "1-2 2-3 3-3a 3a-6a 1-6a 6-5 4-5 4-3a 6a-6"),
    t("furo[3,4-d][1,3]dioxole", "1O 2 3O 3a 4 5O 6 6a", "3-2 2-1 1-6a 6a-3a 3-3a 5-6 5-4 6-6a 3a-4"),
    t("[1,3]dioxolo[4,5-c]pyran", "1O 2 3O 3a 4 5O 6 7 7a", "5-4 4-3a 3a-7a 7a-7 7-6 5-6 1-2 2-3 3-3a 1-7a"),
    t("[1,3]dioxolo[4,5-b]pyran", "1O 2 3O 3a 4O 5 6 7 7a", "4-3a 3a-7a 7a-7 7-6 6-5 4-5 1-2 2-3 3-3a 1-7a"),
    t("bis[1,3]dioxolo[4,5-b:4',5'-d]pyran", "1O 2 3O 3a 4O 5 5a 6O 7 8O 8a 8b", "4-3a 3a-8b 8b-8a 8a-5a 5a-5 4-5 1-2 2-3 3-3a 1-8b 6-7 7-8 8-8a 6-5a"),
    t("pyrano[3,2-d][1,3]dioxine", "1O 2 3O 4 4a 5O 6 7 8 8a", "3-2 2-1 1-8a 8a-4a 4a-4 3-4 8-7 7-6 5-6 8a-8 5-4a"),
    t("phenothiazine", "1 2 3 4 4a 5S 5a 6 7 8 9 9a 10N 10a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 9a-10 10-10a 1-10a 4a-10a"),
    t("phenoxazine", "1 2 3 4 4a 5O 5a 6 7 8 9 9a 10N 10a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 9a-10 10-10a 1-10a 4a-10a"),
    t("phenazine", "1 2 3 4 4a 5N 5a 6 7 8 9 9a 10N 10a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 9a-10 10-10a 1-10a 4a-10a"),
    t("dibenzo[b,d]furan", "1 2 3 4 4a 5O 5a 6 7 8 9 9a 9b", "5-4a 4a-9b 9b-9a 9a-5a 5-5a 1-2 2-3 3-4 4a-4 9b-1 6-7 7-8 8-9 9a-9 5a-6"),
    t("dibenzo[b,d]thiophene", "1 2 3 4 4a 5S 5a 6 7 8 9 9a 9b", "5-4a 4a-9b 9b-9a 9a-5a 5-5a 1-2 2-3 3-4 4a-4 9b-1 6-7 7-8 8-9 9a-9 5a-6"),
    t("dibenzo[b,e][1,4]dioxine", "1 2 3 4 4a 5O 5a 6 7 8 9 9a 10O 10a", "5-4a 4a-10a 10a-10 10-9a 9a-5a 5-5a 1-2 2-3 3-4 4a-4 10a-1 6-7 7-8 8-9 9a-9 5a-6"),
    t("thianthrene", "1 2 3 4 4a 5S 5a 6 7 8 9 9a 10S 10a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 9a-10 10-10a 1-10a 4a-10a"),
    t("phenoxathiine", "1 2 3 4 4a 5O 5a 6 7 8 9 9a 10S 10a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 9a-10 10-10a 1-10a 4a-10a"),
    t("1,10-phenanthroline", "1N 2 3 4 4a 5 6 6a 7 8 9 10N 10a 10b", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-6a 6a-7 7-8 8-9 9-10 10-10a 6a-10a 10a-10b 1-10b 4a-10b"),
    t("4,7-phenanthroline", "1 2 3 4N 4a 5 6 6a 7N 8 9 10 10a 10b", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-6a 6a-7 7-8 8-9 9-10 10-10a 6a-10a 10a-10b 1-10b 4a-10b"),
    t("1,7-phenanthroline", "1N 2 3 4 4a 5 6 6a 7N 8 9 10 10a 10b", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-6a 6a-7 7-8 8-9 9-10 10-10a 6a-10a 10a-10b 1-10b 4a-10b"),
    t("1,4-benzodiazepine", "1N 2 3 4N 5 5a 6 7 8 9 9a", "1-2 2-3 3-4 4-5 5-5a 5a-9a 1-9a 9-8 8-7 7-6 5a-6 9a-9"),
    t("1,5-benzodiazepine", "1N 2 3 4 5N 5a 6 7 8 9 9a", "5-4 4-3 3-2 2-1 1-9a 9a-5a 5-5a 6-7 7-8 8-9 9a-9 5a-6"),
    t("1-benzazepine", "1N 2 3 4 5 5a 6 7 8 9 9a", "1-2 2-3 3-4 4-5 5-5a 5a-9a 1-9a 9-8 8-7 7-6 5a-6 9a-9"),
    t("2-benzazepine", "1 2N 3 4 5 5a 6 7 8 9 9a", "1-2 2-3 3-4 4-5 5-5a 5a-9a 1-9a 9-8 8-7 7-6 5a-6 9a-9"),
    t("3-benzazepine", "1 2 3N 4 5 5a 6 7 8 9 9a", "5-4 4-3 3-2 2-1 1-9a 9a-5a 5-5a 6-7 7-8 8-9 9a-9 5a-6"),
    t("dibenzo[b,f]azepine", "1 2 3 4 4a 5N 5a 6 7 8 9 9a 10 11 11a", "5-4a 4a-11a 11a-11 11-10 10-9a 9a-5a 5-5a 1-2 2-3 3-4 4a-4 11a-1 6-7 7-8 8-9 9a-9 5a-6"),
    t("dibenzo[b,e]azepine", "1 2 3 4 4a 5N 6 6a 7 8 9 10 10a 11 11a", "5-4a 4a-11a 11a-11 11-10a 10a-6a 6a-6 5-6 1-2 2-3 3-4 4a-4 11a-1 7-8 8-9 9-10 10a-10 6a-7"),
    t("dibenzo[b,e]oxepine", "1 2 3 4 4a 5O 6 6a 7 8 9 10 10a 11 11a", "5-4a 4a-11a 11a-11 11-10a 10a-6a 6a-6 5-6 1-2 2-3 3-4 4a-4 11a-1 7-8 8-9 9-10 10a-10 6a-7"),
    t("dibenzo[b,f]oxepine", "1 2 3 4 4a 5O 5a 6 7 8 9 9a 10 11 11a", "5-4a 4a-11a 11a-11 11-10 10-9a 9a-5a 5-5a 1-2 2-3 3-4 4a-4 11a-1 6-7 7-8 8-9 9a-9 5a-6"),
    t("1-benzoxepine", "1O 2 3 4 5 5a 6 7 8 9 9a", "1-2 2-3 3-4 4-5 5-5a 5a-9a 1-9a 9-8 8-7 7-6 5a-6 9a-9"),
    t("pyrido[3,4-b]indole", "1 2N 3 4 4a 4b 5 6 7 8 8a 9N 9a", "9-9a 9a-4a 4a-4b 4b-5 5-6 6-7 7-8 8-8a 9-8a 4b-8a 2-1 4-3 2-3 1-9a 4a-4"),
    t("pyrido[4,3-b]indole", "1 2N 3 4 4a 5N 5a 6 7 8 9 9a 9b", "5-4a 4a-9b 9b-9a 9a-9 9-8 8-7 7-6 6-5a 5-5a 9a-5a 2-1 4-3 2-3 4a-4 1-9b"),
    t("pyrano[3,4-b]indole", "1 2O 3 4 4a 4b 5 6 7 8 8a 9N 9a", "9-9a 9a-4a 4a-4b 4b-5 5-6 6-7 7-8 8-8a 9-8a 4b-8a 2-1 4-3 2-3 1-9a 4a-4"),
    t("imidazo[1,2-a]pyridine", "1N 2 3 4N 5 6 7 8 8a", "4-8a 8a-8 8-7 7-6 6-5 4-5 1-2 2-3 4-3 8a-1"),
    t("imidazo[1,2-a]pyrimidine", "1N 2 3 4N 5 6 7 8N 8a", "4-8a 8a-8 8-7 7-6 6-5 4-5 1-2 2-3 4-3 8a-1"),
    t("imidazo[1,5-a]pyridine", "1 2N 3 4N 5 6 7 8 8a", "4-8a 8a-8 8-7 7-6 6-5 4-5 3-2 2-1 4-3 1-8a"),
    t("imidazo[1,2-b]pyridazine", "1N 2 3 4N 5N 6 7 8 8a", "5-4 4-8a 8a-8 8-7 7-6 5-6 1-2 2-3 4-3 8a-1"),
    t("imidazo[2,1-b][1,3]thiazole", "1S 2 3 4N 5 6 7N 7a", "1-7a 7a-4 4-3 3-2 1-2 7-6 6-5 7a-7 4-5"),
    t("[1,2,4]triazolo[1,5-a]pyrimidine", "1N 2 3N 3a 4N 5 6 7 8N", "8-3a 3a-4 4-5 5-6 6-7 8-7 1-2 2-3 8-1 3-3a"),
    t("[1,2,4]triazolo[4,3-a]pyridine", "1N 2N 3 4N 5 6 7 8 8a", "4-8a 8a-8 8-7 7-6 6-5 4-5 2-1 2-3 4-3 1-8a"),
    t("[1,2,4]triazolo[1,5-a]pyridine", "1N 2 3N 4N 5 6 7 8 8a", "4-8a 8a-8 8-7 7-6 6-5 4-5 3-2 2-1 4-3 1-8a"),
    t("pyrazolo[1,5-a]pyrimidine", "1N 2 3 3a 4N 5 6 7 8N", "8-3a 3a-4 4-5 5-6 6-7 8-7 1-2 2-3 8-1 3-3a"),
    t("pyrazolo[1,5-a]pyridine", "1N 2 3 3a 4 5 6 7 8N", "8-3a 3a-4 4-5 5-6 6-7 8-7 1-2 2-3 8-1 3-3a"),
    t("pyrazolo[3,4-d]pyrimidine", "1N 2N 3 3a 4 5N 6 7N 7a", "5-6 6-7 7-7a 7a-3a 3a-4 5-4 2-1 2-3 1-7a 3a-3"),
    t("pyrazolo[4,3-d]pyrimidine", "1N 2N 3 3a 4N 5 6N 7 7a", "6-5 5-4 4-3a 3a-7a 7a-7 6-7 2-1 2-3 3a-3 1-7a"),
    t("pyrazolo[3,4-b]pyridine", "1N 2N 3 3a 4 5 6 7N 7a", "7-7a 7a-3a 3a-4 4-5 5-6 7-6 2-1 2-3 1-7a 3a-3"),
    t("pyrrolo[2,3-d]pyrimidine", "1N 2 3N 4 4a 5 6 7N 7a", "3-2 2-1 1-7a 7a-4a 4a-4 3-4 5-6 7-6 7-7a 4a-5"),
    t("pyrrolo[3,2-d]pyrimidine", "1N 2 3N 4 4a 5N 6 7 7a", "3-2 2-1 1-7a 7a-4a 4a-4 3-4 7-6 5-6 7a-7 5-4a"),
    t("pyrrolo[2,3-b]pyridine", "1N 2 3 3a 4 5 6 7N 7a", "7-7a 7a-3a 3a-4 4-5 5-6 7-6 3-2 1-2 1-7a 3a-3"),
    t("pyrrolo[3,2-b]pyridine", "1N 2 3 3a 4N 5 6 7 7a", "4-3a 3a-7a 7a-7 7-6 6-5 4-5 3-2 1-2 3a-3 1-7a"),
    t("pyrrolo[2,3-c]pyridine", "1N 2 3 3a 4 5 6N 7 7a", "6-7 7-7a 7a-3a 3a-4 4-5 6-5 3-2 1-2 1-7a 3a-3"),
    t("pyrrolo[3,2-c]pyridine", "1N 2 3 3a 4 5N 6 7 7a", "5-4 4-3a 3a-7a 7a-7 7-6 5-6 3-2 1-2 3a-3 1-7a"),
    t("pyrrolo[1,2-a]pyrazine", "1 2N 3 4 5N 6 7 8 8a", "5-8a 8a-1 1-2 2-3 3-4 5-4 8-7 7-6 5-6 8a-8"),
    t("thieno[2,3-d]pyrimidine", "1N 2 3N 4 4a 5 6 7S 7a", "3-2 2-1 1-7a 7a-4a 4a-4 3-4 5-6 7-6 7-7a 4a-5"),
    t("thieno[3,2-d]pyrimidine", "1N 2 3N 4 4a 5S 6 7 7a", "3-2 2-1 1-7a 7a-4a 4a-4 3-4 7-6 5-6 7a-7 5-4a"),
    t("thieno[3,2-c]pyridine", "1S 2 3 3a 4 5N 6 7 7a", "5-4 4-3a 3a-7a 7a-7 7-6 5-6 3-2 1-2 3a-3 1-7a"),
    t("thieno[2,3-b]pyridine", "1S 2 3 3a 4 5 6 7N 7a", "7-7a 7a-3a 3a-4 4-5 5-6 7-6 3-2 1-2 1-7a 3a-3"),
    t("thieno[3,2-b]thiophene", "1S 2 3 3a 4S 5 6 6a", "1-6a 6a-3a 3a-3 3-2 1-2 6-5 4-5 6a-6 4-3a"),
    t("pyrido[2,3-d]pyrimidine", "1N 2 3N 4 4a 5 6 7 8N 8a", "3-2 2-1 1-8a 8a-4a 4a-4 3-4 5-6 6-7 8-7 8-8a 4a-5"),
    t("pyrido[3,2-d]pyrimidine", "1N 2 3N 4 4a 5N 6 7 8 8a", "3-2 2-1 1-8a 8a-4a 4a-4 3-4 8-7 7-6 5-6 8a-8 5-4a"),
    t("pyrido[1,2-a]pyrimidine", "1N 2 3 4 5N 6 7 8 9 9a", "5-9a 9a-1 1-2 2-3 3-4 5-4 9-8 8-7 7-6 5-6 9a-9"),
    t("[1,2,3]triazolo[4,5-d]pyrimidine", "1N 2N 3N 3a 4N 5 6N 7 7a", "6-5 5-4 4-3a 3a-7a 7a-7 6-7 1-2 2-3 3-3a 1-7a"),
    t("imidazo[4,5-b]pyridine", "1N 2 3N 3a 4N 5 6 7 7a", "4-3a 3a-7a 7a-7 7-6 6-5 4-5 1-2 2-3 3-3a 1-7a"),
    t("imidazo[4,5-c]pyridine", "1N 2 3N 3a 4 5N 6 7 7a", "5-4 4-3a 3a-7a 7a-7 7-6 5-6 1-2 2-3 3-3a 1-7a"),
    t("imidazo[4,5-d]pyridazine", "1N 2 3N 3a 4 5N 6N 7 7a", "5-6 6-7 7-7a 7a-3a 3a-4 5-4 3-2 2-1 1-7a 3-3a"),
    t("2,1,3-benzothiadiazole", "1N 2S 3N 3a 4 5 6 7 7a", "3-2 2-1 1-7a 7a-3a 3-3a 4-5 5-6 6-7 7a-7 3a-4"),
    t("2,1,3-benzoxadiazole", "1N 2O 3N 3a 4 5 6 7 7a", "3-2 2-1 1-7a 7a-3a 3-3a 4-5 5-6 6-7 7a-7 3a-4"),
    t("1,2,3-benzotriazine", "1N 2N 3N 4 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("1,2,4-benzotriazine", "1N 2N 3 4N 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("1,4-benzothiazine", "1S 2 3 4N 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("1,4-benzoxazine", "1O 2 3 4N 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("1,3-benzoxazine", "1O 2 3N 4 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("3,1-benzoxazine", "1N 2 3O 4 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("2,3-benzoxazine", "1 2O 3N 4 4a 5 6 7 8 8a", "1-2 2-3 3-4 4-4a 4a-8a 1-8a 8-7 7-6 6-5 4a-5 8a-8"),
    t("quinolizine", "1 2 3 4 5N 6 7 8 9 9a", "1-2 2-3 3-4 4-5 5-6 6-7 7-8 8-9 9-9a 1-9a 5-9a"),
    t("indolizine", "1 2 3 4N 5 6 7 8 8a", "1-2 2-3 3-4 4-5 5-6 6-7 7-8 8-8a 1-8a 4-8a"),
    t("pyrrolizine", "1 2 3 4N 5 6 7 7a", "1-2 2-3 3-4 4-5 5-6 6-7 7-7a 1-7a 4-7a"),
    t("acenaphthylene", "1 2 2a 3 4 5 5a 6 7 8 8a 8b", "1-2 2-2a 2a-3 3-4 4-5 5-5a 5a-6 6-7 7-8 8-8a 1-8a 8a-8b 2a-8b 5a-8b"),
    t("phenalene", "1 2 3 3a 4 5 6 6a 7 8 9 9a 9b", "1-2 2-3 3-3a 3a-4 4-5 5-6 6-6a 6a-7 7-8 8-9 9-9a 1-9a 9a-9b 3a-9b 6a-9b"),
    t("pyrene", "1 2 3 3a 4 5 5a 6 7 8 8a 9 10 10a 10b 10c", "1-2 2-3 3-3a 3a-4 4-5 5-5a 5a-6 6-7 7-8 8-8a 8a-9 9-10 10-10a 1-10a 10a-10b 3a-10b 10b-10c 5a-10c 8a-10c"),
    t("chrysene", "1 2 3 4 4a 4b 5 6 6a 7 8 9 10 10a 10b 11 12 12a", "1-2 2-3 3-4 4-4a 4a-4b 4b-5 5-6 6-6a 6a-7 7-8 8-9 9-10 10-10a 6a-10a 10a-10b 4b-10b 10b-11 11-12 12-12a 1-12a 4a-12a"),
    t("triphenylene", "1 2 3 4 4a 4b 5 6 7 8 8a 8b 9 10 11 12 12a 12b", "1-2 2-3 3-4 4-4a 4a-4b 4b-5 5-6 6-7 7-8 8-8a 4b-8a 8a-8b 8b-9 9-10 10-11 11-12 12-12a 8b-12a 12a-12b 1-12b 4a-12b"),
    t("tetracene", "1 2 3 4 4a 5 5a 6 6a 7 8 9 10 10a 11 11a 12 12a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-6 6-6a 6a-7 7-8 8-9 9-10 10-10a 6a-10a 10a-11 11-11a 5a-11a 11a-12 12-12a 1-12a 4a-12a"),
    t("tetraphene", "1 2 3 4 4a 5 6 6a 7 7a 8 9 10 11 11a 12 12a 12b", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-6a 6a-7 7-7a 7a-8 8-9 9-10 10-11 11-11a 7a-11a 11a-12 12-12a 6a-12a 12a-12b 1-12b 4a-12b"),
    t("fluoranthene", "1 2 3 3a 4 5 6 6a 6b 7 8 9 10 10a 10b 10c", "1-2 2-3 3-3a 3a-4 4-5 5-6 6-6a 6a-6b 6b-7 7-8 8-9 9-10 10-10a 6b-10a 10a-10b 1-10b 10b-10c 3a-10c 6a-10c"),
    t("biphenylene", "1 2 3 4 4a 4b 5 6 7 8 8a 8b", "1-2 2-3 3-4 4-4a 4a-4b 4b-5 5-6 6-7 7-8 8-8a 4b-8a 8a-8b 1-8b 4a-8b"),
    t("perylene", "1 2 3 3a 4 5 6 6a 6b 7 8 9 9a 10 11 12 12a 12b 12c 12d", "1-2 2-3 3-3a 3a-4 4-5 5-6 6-6a 6a-6b 6b-7 7-8 8-9 9-9a 9a-10 10-11 11-12 12-12a 12a-12b 1-12b 3a-12c 6a-12c 12b-12c 6b-12d 9a-12d 12a-12d"),
    t("1,6-naphthyridine", "1N 2 3 4 4a 5 6N 7 8 8a", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-7 7-8 8-8a 1-8a 4a-8a"),
    t("1,7-naphthyridine", "1N 2 3 4 4a 5 6 7N 8 8a", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-7 7-8 8-8a 1-8a 4a-8a"),
    t("2,6-naphthyridine", "1 2N 3 4 4a 5 6N 7 8 8a", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-7 7-8 8-8a 1-8a 4a-8a"),
    t("2,7-naphthyridine", "1 2N 3 4 4a 5 6 7N 8 8a", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-7 7-8 8-8a 1-8a 4a-8a"),
    t("cyclopenta[b]pyridine", "1N 2 3 4 4a 5 6 7 7a", "1-7a 7a-4a 4a-4 4-3 3-2 1-2 5-6 6-7 7a-7 4a-5"),
    t("cyclopenta[c]pyridine", "1 2N 3 4 4a 5 6 7 7a", "2-1 1-7a 7a-4a 4a-4 4-3 2-3 5-6 6-7 7a-7 4a-5"),
    t("benzo[h]quinoline", "1N 2 3 4 4a 5 6 6a 7 8 9 10 10a 10b", "1-2 2-3 3-4 4-4a 4a-5 5-6 6-6a 6a-10a 10a-10b 1-10b 4a-10b 10-9 9-8 8-7 6a-7 10a-10"),
    t("benzo[f]quinoline", "1 2 3 4N 4a 5 6 6a 7 8 9 10 10a 10b", "4-3 3-2 2-1 1-10b 10b-10a 10a-6a 6a-6 6-5 5-4a 4-4a 10b-4a 7-8 8-9 9-10 10a-10 6a-7"),
    t("benzo[g]quinoline", "1N 2 3 4 4a 5 5a 6 7 8 9 9a 10 10a", "1-2 2-3 3-4 4-4a 4a-5 5-5a 5a-9a 9a-10 10-10a 1-10a 4a-10a 9-8 8-7 7-6 5a-6 9a-9"),
    t("naphtho[2,3-b]furan", "1O 2 3 3a 4 4a 5 6 7 8 8a 9 9a", "1-9a 9a-3a 3a-3 3-2 1-2 4-4a 4a-5 5-6 6-7 7-8 8-8a 9-8a 4a-8a 9-9a 3a-4"),
    t("naphtho[2,1-b]furan", "1 2 3O 3a 4 5 5a 6 7 8 9 9a 9b", "3-3a 3a-9b 9b-1 1-2 3-2 4-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 3a-4 9b-9a"),
    t("naphtho[1,2-b]furan", "1O 2 3 3a 4 5 5a 6 7 8 9 9a 9b", "1-9b 9b-3a 3a-3 3-2 1-2 4-5 5-5a 5a-6 6-7 7-8 8-9 9-9a 5a-9a 9b-9a 3a-4"),
    t("chromeno[4,3-c]pyrazole", "1N 2N 3 3a 4 5O 5a 6 7 8 9 9a 9b", "2-1 1-9b 9b-3a 3a-3 2-3 5-4 9a-9 9-8 8-7 7-6 6-5a 5-5a 9a-5a 9b-9a 4-3a"),
    t("furo[3,2-b]pyridine", "1O 2 3 3a 4N 5 6 7 7a", "4-3a 3a-7a 7a-7 7-6 6-5 4-5 3-2 1-2 3a-3 1-7a"),
    t("furo[2,3-b]pyridine", "1O 2 3 3a 4 5 6 7N 7a", "7-7a 7a-3a 3a-4 4-5 5-6 7-6 3-2 1-2 1-7a 3a-3"),
    t("furo[3,2-c]pyran", "1O 2 3 3a 4 5O 6 7 7a", "5-4 4-3a 3a-7a 7a-7 7-6 5-6 3-2 1-2 3a-3 1-7a"),
    t("pyrano[2,3-c]pyrazole", "1N 2N 3 3a 4 5 6 7O 7a", "2-1 1-7a 7a-3a 3a-3 2-3 4-5 5-6 7-6 7-7a 3a-4"),
    t("thiazolo[5,4-d]pyrimidine", "1N 2 3S 3a 4N 5 6N 7 7a", "6-5 5-4 4-3a 3a-7a 7a-7 6-7 3-2 2-1 3-3a 1-7a"),
    t("oxazolo[4,5-b]pyridine", "1O 2 3N 3a 4N 5 6 7 7a", "4-3a 3a-7a 7a-7 7-6 6-5 4-5 1-2 2-3 3-3a 1-7a"),
    t("benzo[d]imidazo[2,1-b]thiazole", "1N 2 3 4N 4a 5 6 7 8 8a 9S 9a", "9-9a 9a-4 4-4a 4a-8a 9-8a 1-2 2-3 9a-1 4-3 8-7 7-6 6-5 4a-5 8a-8"),
];
// Nur gesättigt benannt (kein "mancude"-Stamm): Adamantan
export const SATURATED_ONLY = new Set(["adamantane"]);
