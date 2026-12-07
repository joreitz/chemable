import sys
import json
from rdkit import Chem
from rdkit.Chem import Descriptors, rdMolDescriptors
from rdkit.Chem import AllChem, rdDepictor
from rdkit.Geometry import Point3D

def generate_structure(smiles, mode="3d"):
    try:
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            raise ValueError("Ungültiger SMILES")
            
        if mode == "info":
            # Für Ansatztabellen: kanonischer SMILES, Summenformel und Molmasse
            print(json.dumps({"smiles": Chem.MolToSmiles(mol), "formula": rdMolDescriptors.CalcMolFormula(mol),
                              "mw": round(Descriptors.MolWt(mol), 3)}))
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
            rdDepictor.SetPreferCoordGen(True)
            res = rdDepictor.Compute2DCoords(mol)
            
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

        print(Chem.MolToMolBlock(mol))
        
    except Exception as e:
        print(f"ERROR: {str(e)}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    if len(sys.argv) > 1:
        smiles_input = sys.argv[1]
        # Standard ist "3d", aber wir können jetzt auch "2d" übergeben!
        mode_input = sys.argv[2] if len(sys.argv) > 2 else "3d"
        generate_structure(smiles_input, mode_input)