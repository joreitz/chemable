# scripts/eht_reference.py
# Referenzwerte für test/eht.test.js: Geometrien und Orbitalenergien aus RDKit/YAeHMOP.
# Aufruf: .venv/bin/python scripts/eht_reference.py test/eht-reference.json
import json, os, sys
from rdkit import Chem
from rdkit.Chem import AllChem, rdEHTTools
import numpy as np
out=[]
def run(name, m, charge=0):
    ok,r=rdEHTTools.RunMol(m, keepOverlapAndHamiltonianMatrices=True)
    assert ok, name
    c=m.GetConformer()
    S=np.array(r.GetOverlapMatrix())
    out.append(dict(name=name, charge=Chem.GetFormalCharge(m), electrons=r.numElectrons,
      atoms=[dict(el=a.GetSymbol(), x=round(c.GetAtomPosition(i).x,6), y=round(c.GetAtomPosition(i).y,6), z=round(c.GetAtomPosition(i).z,6)) for i,a in enumerate(m.GetAtoms())],
      energies=[round(float(e),5) for e in r.GetOrbitalEnergies()]))
for name,smi in [("water","O"),("formaldehyde","C=O"),("ethene","C=C"),("benzene","c1ccccc1"),("pyridine","c1ccncc1"),("acetonitrile","CC#N"),
   ("thiophene","c1ccsc1"),("chlorobenzene","Clc1ccccc1"),("bromoethane","CCBr"),("iodomethane","CI"),("trimethylphosphine","CP(C)C"),
   ("tetramethylsilane","C[Si](C)(C)C"),("trimethylborane","CB(C)C"),("ammonium","[NH4+]"),("acetate","CC(=O)[O-]"),("DMSO","CS(C)=O"),("trimethylaluminium","C[Al](C)C"),
   ("tetramethylstannane","C[Sn](C)(C)C"),("fluoroform","FC(F)F"),("dimethyl selenide","C[Se]C"),("caffeine","Cn1cnc2c1c(=O)n(C)c(=O)n2C")]:
    m=Chem.AddHs(Chem.MolFromSmiles(smi)); assert AllChem.EmbedMolecule(m,randomSeed=7)==0
    AllChem.UFFOptimizeMolecule(m); 
    # auf 6 Stellen runden, damit beide Rechnungen dieselbe Geometrie sehen
    c=m.GetConformer()
    for i in range(m.GetNumAtoms()):
        p=c.GetAtomPosition(i); c.SetAtomPosition(i,[round(p.x,6),round(p.y,6),round(p.z,6)])
    run(name,m)
def xyz(name, rows, charge=0):
    rw=Chem.RWMol(); conf=Chem.Conformer(len(rows))
    for i,(e,x,y,z) in enumerate(rows):
        a=Chem.Atom(e); a.SetNoImplicit(True); rw.AddAtom(a); conf.SetAtomPosition(i,[round(x,6),round(y,6),round(z,6)])
    if charge: rw.GetAtomWithIdx(0).SetFormalCharge(charge)
    m=rw.GetMol(); m.AddConformer(conf); m.UpdatePropertyCache(strict=False); run(name,m)
def octa(M,L1,L2,d1,d2):
    r=[(M,0,0,0)]
    for v in np.array([[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],float): r+=[(L1,*(v*d1))]+([(L2,*(v*(d1+d2)))] if L2 else [])
    return r
xyz("Cr(CO)6",octa("Cr","C","O",1.91,1.14)); xyz("Mo(CO)6",octa("Mo","C","O",2.06,1.14)); xyz("PtCl4 2-",[("Pt",0,0,0)]+[("Cl",*(np.array(v)*2.31)) for v in [(1,0,0),(-1,0,0),(0,.6,.8),(0,-.6,-.8)]],-2)
t=np.arange(5)*2*np.pi/5
fc=[("Fe",0,0,0)]
for z in(1.65,-1.65):
    fc+=[("C",1.215*np.cos(a),1.215*np.sin(a),z) for a in t]+[("H",2.3*np.cos(a),2.3*np.sin(a),z) for a in t]
xyz("ferrocene",fc)
xyz("CeF4 (f shell)",[("Ce",0,0,0)]+[("F",*(np.array(v)*1.2)) for v in [(1,1,1),(1,-1,-1),(-1,1,-1),(-1,-1,1)]])
xyz("LuO+ (f shell)",[("Lu",0,0,0),("O",0.7,1.1,1.3)],1)
with open(sys.argv[1],"w") as f: json.dump(out,f)
for o in out: print(o["name"],o["electrons"],len(o["energies"]))
sys.stdout.flush()
os._exit(0)      # rdEHTTools stürzt beim regulären Beenden des Interpreters ab, die Datei ist da schon geschrieben
