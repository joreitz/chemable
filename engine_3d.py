import sys
import json
from rdkit import Chem
from rdkit.Chem import rdMolDescriptors
from rdkit.Chem import AllChem, rdDepictor, rdCoordGen
from rdkit.Geometry import Point3D
import macrocycle_2d
import reaction_name
import retro_suggest

def read_molfile(path):
    # Gezeichnete Struktur als MOL-Block: Keile und Doppelbindungsgeometrie legen die Stereochemie fest
    with open(path, encoding="utf-8") as f:
        block = f.read()
    mol = Chem.MolFromMolBlock(block, sanitize=True, removeHs=False)
    if mol is None:
        # Ungewöhnliche Valenzen (z. B. hypervalent gezeichnet): ohne Prüfung einlesen, Stereo trotzdem übernehmen
        mol = Chem.MolFromMolBlock(block, sanitize=False, removeHs=False)
        if mol is None:
            raise ValueError("Unreadable structure")
        mol.UpdatePropertyCache(strict=False)
        Chem.GetSymmSSSR(mol)
        Chem.AssignChiralTypesFromBondDirs(mol)
        Chem.DetectBondStereochemistry(mol)
        Chem.AssignStereochemistry(mol, cleanIt=True, force=True)
    return mol

def ez_bonds(mol):
    # E/Z der Doppelbindungen (Index -> E/Z); nur festgelegte zählen
    Chem.AssignStereochemistry(mol, cleanIt=True, force=True)
    return {b.GetIdx(): b.GetStereo() for b in mol.GetBonds()
            if b.GetStereo() in (Chem.BondStereo.STEREOE, Chem.BondStereo.STEREOZ)}

def layout_keeps_ez(mol, want):
    # Ergibt die neue Lage dieselbe E/Z-Geometrie? (CoordGen hält sie in Makrozyklen nicht immer ein)
    if not want:
        return True
    try:
        back = Chem.MolFromMolBlock(Chem.MolToMolBlock(mol), sanitize=True, removeHs=False)
        if back is None:
            return True
        got = ez_bonds(back)
        return all(got.get(i) == st for i, st in want.items())
    except Exception:
        return True

def uneven_bonds(mol):
    # Wie ungleich sind die Bindungen? Anzahl stark (über 40 %) vom Median abweichender, dann größte Abweichung.
    # Kleine Abweichungen (Makrozyklen in CoordGen) zählen nicht.
    if mol.GetNumConformers() == 0 or mol.GetNumBonds() == 0:
        return (0, 0.0)
    c = mol.GetConformer()
    ls = []
    for b in mol.GetBonds():
        p, q = c.GetAtomPosition(b.GetBeginAtomIdx()), c.GetAtomPosition(b.GetEndAtomIdx())
        ls.append(((p.x - q.x) ** 2 + (p.y - q.y) ** 2) ** 0.5)
    med = sorted(ls)[len(ls) // 2] or 1.0
    dev = [abs(l / med - 1) for l in ls]
    return (sum(d > 0.4 for d in dev), round(max(dev), 2))

def outward_macrocycle(mol, want, best):
    # Zeigen Substituenten in einen Makrozyklus (Lacton-C=O, Methyle), eine Ringform suchen, bei der sie außen liegen.
    # Übernommen nur, wenn E/Z stimmt, die Bindungen gleichmäßig bleiben und nichts zusätzlich überlappt
    def rate(conf):
        mol.RemoveAllConformers()
        mol.AddConformer(conf, assignId=True)
        return (0 if layout_keeps_ez(mol, want) else 1, uneven_bonds(mol)[0], macrocycle_2d.inward(mol) + macrocycle_2d.clashes(mol))
    if not macrocycle_2d.macro_rings(mol):
        return best
    now = rate(best[2])
    if now[2] == 0 or macrocycle_2d.inward(mol) == 0:
        return best
    for conf in macrocycle_2d.candidates(mol):
        r = rate(conf)
        if r < now:
            now, best = r, (r, 0, conf)
        if r == (0, 0, 0):
            break
    return best

def compute_2d(mol):
    # CoordGen (schöne Ringe, Makrozyklen auf dem Wabengitter) und RDKits klassisches Layout; genommen wird
    # das, das E/Z einhält und die gleichmäßigeren Bindungen hat (CoordGen verzieht Metallkomplexe), bei Gleichstand CoordGen
    # Reihenfolge: CoordGen, CoordGen mit gröberem Minimierer (große Polyen-Makrolide wie Pentamycin: sonst
    # gedehnte Bindungen), klassisches Layout
    want = ez_bonds(mol)
    best = None
    for kind in ("coordgen", "coordgen-coarse", "classic"):
        if kind == "classic":
            rdDepictor.SetPreferCoordGen(False)
            res = rdDepictor.Compute2DCoords(mol)
        else:
            p = rdCoordGen.CoordGenParams()
            if kind == "coordgen-coarse":
                p.minimizerPrecision = p.minimizerPrecision * 10
            res = rdCoordGen.AddCoords(mol, p)
            res = 0 if res is None else res
        score = (0 if layout_keeps_ez(mol, want) else 1,) + uneven_bonds(mol)
        if best is None or score < best[0]:
            best = (score, res, Chem.Conformer(mol.GetConformer()))
        if score[0] == 0 and score[1] == 0:
            break
    best = outward_macrocycle(mol, want, best)
    mol.RemoveAllConformers()
    mol.AddConformer(best[2], assignId=True)
    return best[1]

def molblock_v2000(mol):
    # Dative Bindungen (Ru<-O, Ligand -> Metall) erzwingen sonst V3000; als V2000-Bindungstyp 9 (Koordination,
    # erstes Atom = Donor) schreiben, Chemable liest ihn als Koordinationsbindung
    dative = [b.GetIdx() for b in mol.GetBonds() if b.GetBondType() == Chem.BondType.DATIVE]
    if not dative:
        return Chem.MolToMolBlock(mol)
    rw = Chem.RWMol(mol)
    for i in dative:
        rw.GetBondWithIdx(i).SetBondType(Chem.BondType.SINGLE)
    lines = Chem.MolToMolBlock(rw, kekulize=False).split("\n")
    ci = next(i for i, l in enumerate(lines) if "V2000" in l)
    na = int(lines[ci][:3])
    for i in dative:
        l = lines[ci + 1 + na + i]
        lines[ci + 1 + na + i] = l[:6] + "  9" + l[9:]
    return "\n".join(lines)

def build_geometry(path):
    # 3D-Geometrie mit allen H aus einem Molekülgraphen (JSON von chemistry/eht/geometry.ts). Anders als über SMILES bleiben
    # Stereozentren (Keile), E/Z (Lage in der Zeichnung), H-Zahlen, Radikale und Donorbindungen erhalten. Nicht für Metallkomplexe.
    # Ausgabe: {"atoms": [[Element, x, y, z], …], "method": Kraftfeld oder ""}
    with open(path, encoding="utf-8") as f:
        g = json.load(f)
    rw = Chem.RWMol()
    flat = Chem.Conformer(len(g["atoms"]))
    flat.Set3D(False)
    for i, a in enumerate(g["atoms"]):
        at = Chem.Atom(a["el"])
        at.SetFormalCharge(a["charge"])
        at.SetNumRadicalElectrons(a["radical"])
        at.SetNumExplicitHs(a["h"])
        at.SetNoImplicit(True)
        rw.AddAtom(at)
        flat.SetAtomPosition(i, Point3D(a["x"], a["y"], 0.0))
    kinds = {0: Chem.BondType.DATIVE, 1: Chem.BondType.SINGLE, 2: Chem.BondType.DOUBLE, 3: Chem.BondType.TRIPLE}
    for a, b, order, wedge in g["bonds"]:
        n = rw.AddBond(a, b, kinds[order])
        if wedge:
            rw.GetBondWithIdx(n - 1).SetBondDir(Chem.BondDir.BEGINWEDGE if wedge > 0 else Chem.BondDir.BEGINDASH)
    mol = rw.GetMol()
    mol.AddConformer(flat, assignId=True)
    Chem.SanitizeMol(mol)
    Chem.AssignChiralTypesFromBondDirs(mol)
    Chem.DetectBondStereochemistry(mol)
    Chem.AssignStereochemistry(mol, cleanIt=True, force=True)
    mol = Chem.AddHs(mol)

    ok = -1
    for random_start in (False, True):
        params = AllChem.ETKDGv3()
        params.randomSeed = 42                      # gleiche Zeichnung, gleiche Geometrie
        params.useRandomCoords = random_start
        ok = AllChem.EmbedMolecule(mol, params)
        if ok == 0:
            break
    if ok != 0:
        raise ValueError("RDKit found no 3D geometry")
    method = ""
    if mol.GetNumAtoms() > 1:
        # MMFF hält Carbene für linear, UFF knickt sie richtig ab
        carbene = any(a.GetNumRadicalElectrons() >= 2 for a in mol.GetAtoms())
        if not carbene and AllChem.MMFFHasAllMoleculeParams(mol):
            AllChem.MMFFOptimizeMolecule(mol, maxIters=2000)
            method = "MMFF94"
        elif AllChem.UFFHasAllMoleculeParams(mol):
            AllChem.UFFOptimizeMolecule(mol, maxIters=2000)
            method = "UFF"
    conf = mol.GetConformer()
    atoms = []
    for a in mol.GetAtoms():
        p = conf.GetAtomPosition(a.GetIdx())
        atoms.append([a.GetSymbol(), round(p.x, 5), round(p.y, 5), round(p.z, 5)])
    print(json.dumps({"atoms": atoms, "method": method}))

def generate_structure(smiles, mode="3d"):
    try:
        if mode == "geom":
            build_geometry(smiles)
            return

        if mode == "rxn":
            # Gezeichnete Reaktion benennen (chemistry/named-reaction.ts): smiles ist der Pfad zur JSON-Anfrage
            with open(smiles, encoding="utf-8") as f:
                print(json.dumps(reaction_name.run(json.load(f))))
            return

        if mode == "retro":
            # Vorstufen vorschlagen (chemistry/retro-suggest.ts): smiles ist der Pfad zur JSON-Anfrage
            with open(smiles, encoding="utf-8") as f:
                print(json.dumps(retro_suggest.run(json.load(f))))
            return

        if mode == "2dmol":
            # Aufräumen: Stereozentren und E/Z bleiben erhalten, Keile setzt RDKit passend zum neuen Layout
            mol = read_molfile(smiles)
            compute_2d(mol)
            print(Chem.MolToMolBlock(mol))
            return

        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            raise ValueError("Ungültiger SMILES")
            
        if mode == "info":
            # Für Ansatztabellen: kanonischer SMILES, Summenformel und Molmasse
            print(json.dumps({"smiles": Chem.MolToSmiles(mol), "formula": rdMolDescriptors.CalcMolFormula(mol),
                              "mw": round(rdMolDescriptors._CalcMolWt(mol), 3)}))
            return

        if mode == "3d":
            # Echtes 3D mit Kraftfeld für den Viewer
            mol = Chem.AddHs(mol)
            params = AllChem.ETKDGv3()
            params.useRandomCoords = True
            AllChem.EmbedMolecule(mol, params)
            AllChem.UFFOptimizeMolecule(mol)
            # Mehrere Moleküle nebeneinander legen statt übereinander (sonst ein "Haufen")
            frags = Chem.GetMolFrags(mol)
            if len(frags) > 1 and mol.GetNumConformers() > 0:
                conf = mol.GetConformer()
                x_next = None
                for frag in frags:
                    xs = [conf.GetAtomPosition(i).x for i in frag]
                    shift = 0.0 if x_next is None else x_next - min(xs)
                    for i in frag:
                        p = conf.GetAtomPosition(i)
                        conf.SetAtomPosition(i, Point3D(p.x + shift, p.y, p.z))
                    x_next = max(xs) + shift + 3.0
            
        elif mode == "2d":
            # Versuch 1: CoordGen (schöne Ringe und Makrozyklen), sonst RDKits klassisches Layout
            res = compute_2d(mol)
            
            # Versuch 2 (Fallback): Wenn 2D fehlschlägt (z.B. Tripod-Liganden),
            # berechnen wir es in 3D und drücken die Z-Achse auf 0 (isometrisches 2D)
            if res != 0:
                params = AllChem.ETKDGv3()
                params.useRandomCoords = True
                AllChem.EmbedMolecule(mol, params)
                if mol.GetNumConformers() > 0:
                    conf = mol.GetConformer()
                    for i in range(mol.GetNumAtoms()):
                        pos = conf.GetAtomPosition(i)
                        # Z-Achse ausradieren für den 2D Canvas!
                        conf.SetAtomPosition(i, Point3D(pos.x, pos.y, 0.0))

        print(molblock_v2000(mol) if mode == "2d" else Chem.MolToMolBlock(mol))
        
    except Exception as e:
        print(f"ERROR: {str(e)}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    if len(sys.argv) > 1:
        smiles_input = sys.argv[1]
        # Standard ist "3d", aber wir können jetzt auch "2d" übergeben!
        mode_input = sys.argv[2] if len(sys.argv) > 2 else "3d"
        generate_structure(smiles_input, mode_input)