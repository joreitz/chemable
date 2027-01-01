# Makrozyklen: nichts zeigt in den Ring, Stereo bleibt. Aufruf über macrocycle.test.js
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import engine_3d
import macrocycle_2d
from rdkit import Chem

CASES = {
    "bafilomycin A1": "C[C@H]1C/C(=C/C=C/[C@@H]([C@H](OC(=O)/C(=C/C(=C/[C@H]([C@H]1O)C)/C)/OC)[C@@H](C)[C@H]([C@H](C)[C@]2(C[C@H]([C@@H]([C@H](O2)C(C)C)C)O)O)O)OC)/C",
    "polyene lactone": "O=C1/C=C/C=C/CCCC/C=C/C=C/CC(C)O1",
    "zearalenone": "C[C@H]1CCCC(=O)CCC/C=C/C2=C(C(=CC(=C2)O)O)C(=O)O1",
}
failed = 0
for name, smiles in CASES.items():
    mol = Chem.MolFromSmiles(smiles)
    want = Chem.MolToSmiles(mol)
    for s in Chem.MolToRandomSmilesVect(mol, 15, randomSeed=1):
        m = Chem.MolFromSmiles(s)
        engine_3d.compute_2d(m)
        back = Chem.MolToSmiles(Chem.MolFromMolBlock(Chem.MolToMolBlock(m)))
        if macrocycle_2d.inward(m) or back != want or engine_3d.uneven_bonds(m)[0]:
            failed += 1
            print(name, "inward", macrocycle_2d.inward(m), "stereo kept", back == want, "uneven", engine_3d.uneven_bonds(m))
sys.exit(1 if failed else 0)
