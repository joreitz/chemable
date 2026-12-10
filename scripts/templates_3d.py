# scripts/templates_3d.py
# Erzeugt src/templates-3d.ts: perspektivische Vorlagen (Sessel, Wanne, Decalin, Käfige, Glucose).
# Geometrie aus RDKit (ETKDG + MMFF) oder idealen Koordinaten, ausgerichtet an Ringebene bzw. Brückenköpfen,
# orthografisch projiziert. z = Tiefe; Bindungen werden von hinten nach vorn sortiert, damit in Chemable
# die vordere (spätere) Bindung die hintere an Kreuzungen unterbricht.
#
#   .venv/bin/python scripts/templates_3d.py
import json, math, os
import numpy as np
from rdkit import Chem
from rdkit.Chem import AllChem

L = 60.0   # Bindungslänge in Chemable (px), für die die Koordinaten gelten
OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'templates-3d.ts')


def embed(smi, keepH=False, seed=11):
    m = Chem.AddHs(Chem.MolFromSmiles(smi))
    ps = AllChem.ETKDGv3(); ps.randomSeed = seed
    AllChem.EmbedMolecule(m, ps); AllChem.MMFFOptimizeMolecule(m, maxIters=2000)
    if not keepH: m = Chem.RemoveHs(m)
    return m, m.GetConformer().GetPositions()


def R(elev, azim, roll=0.0):
    """Blickrichtung: erst um die Hochachse (azim), dann kippen (elev), dann rollen."""
    ax, ay, az = map(math.radians, (elev, azim, roll))
    Rx = np.array([[1, 0, 0], [0, math.cos(ax), -math.sin(ax)], [0, math.sin(ax), math.cos(ax)]])
    Ry = np.array([[math.cos(ay), 0, math.sin(ay)], [0, 1, 0], [-math.sin(ay), 0, math.cos(ay)]])
    Rz = np.array([[math.cos(az), -math.sin(az), 0], [math.sin(az), math.cos(az), 0], [0, 0, 1]])
    return Rz @ Rx @ Ry


def frame_axes(P, x, up, roll=0.0):
    """x-Achse durch zwei Atome (Brückenköpfe), y zu den up-Atomen, optional um x gedreht."""
    P = P - P.mean(0)
    X = P[x[1]] - P[x[0]]; X /= np.linalg.norm(X)
    U = P[up].mean(0); U -= X * U.dot(X); U /= np.linalg.norm(U)
    Q = P @ np.stack([X, U, np.cross(X, U)]).T
    r = math.radians(roll)
    return Q @ np.array([[1, 0, 0], [0, math.cos(r), -math.sin(r)], [0, math.sin(r), math.cos(r)]]).T


def frame_ring(P, ring, xa, xb, upatom):
    """y = Normale der Ringebene (upatom liegt oben), x von xa nach xb (Mittelpunkte)."""
    P = P - P[ring].mean(0)
    _, _, Vt = np.linalg.svd(P[ring] - P[ring].mean(0)); N = Vt[2]
    if P[upatom].dot(N) < 0: N = -N
    X = P[xb].mean(0) - P[xa].mean(0); X -= N * X.dot(N); X /= np.linalg.norm(X)
    return P @ np.stack([X, N, np.cross(X, N)]).T


def frame_cube(m, P):
    """Würfelkanten am Atom 0 als Achsen."""
    P0 = P - P.mean(0); nb = [n.GetIdx() for n in m.GetAtomWithIdx(0).GetNeighbors()]
    E = np.stack([P0[n] - P0[0] for n in nb]); E /= np.linalg.norm(E, axis=1)[:, None]
    E[1] -= E[0] * E[1].dot(E[0]); E[1] /= np.linalg.norm(E[1]); E[2] = np.cross(E[0], E[1])
    return P0 @ E.T


def heavy_bond_len(m, P):
    return float(np.median([np.linalg.norm(P[b.GetBeginAtomIdx()] - P[b.GetEndAtomIdx()]) for b in m.GetBonds()
                            if 'H' not in (b.GetBeginAtom().GetSymbol(), b.GetEndAtom().GetSymbol())]))


def project(m, P, view, k=None):
    """Atome (Element, x, y, z) in Bindungslängen (Canvas: y nach unten) und Bindungen (i, j, Typ)."""
    Q = P @ R(*view).T
    k = k or 1.0 / heavy_bond_len(m, P)
    atoms = [(m.GetAtomWithIdx(i).GetSymbol(), Q[i, 0] * k, -Q[i, 1] * k, Q[i, 2] * k) for i in range(m.GetNumAtoms())]
    bonds = [(b.GetBeginAtomIdx(), b.GetEndAtomIdx(), {2.0: 2, 3.0: 3}.get(b.GetBondTypeAsDouble(), 1)) for b in m.GetBonds()]
    return atoms, bonds


def lengthen_h(m, P, length=1.35):
    """C–H-Bindungen für die Zeichnung verlängern (Å), damit axiale/äquatoriale H lesbar sind."""
    P = P.copy()
    for b in m.GetBonds():
        i, j = b.GetBeginAtomIdx(), b.GetEndAtomIdx()
        if m.GetAtomWithIdx(j).GetSymbol() == 'H': i, j = j, i
        if m.GetAtomWithIdx(i).GetSymbol() == 'H':
            d = P[i] - P[j]; P[i] = P[j] + d / np.linalg.norm(d) * length
    return P


templates = []


def emit(name, aliases, atoms, bonds, fuse, root=None, ref=L):
    """fuse: Bindung (i, j) zum Anlegen an eine Bindung; root: Atom zum Anhängen an ein Atom; ref: Bezugslänge."""
    order = ([root] if root is not None else []) + [i for i in range(len(atoms)) if i != root]
    ids = {i: k + 1 for k, i in enumerate(order)}
    A = [{'id': ids[i], 'element': atoms[i][0], 'x': round(atoms[i][1] * L, 1), 'y': round(atoms[i][2] * L, 1),
          'z': round(atoms[i][3] * L, 1)} for i in order]
    depth = lambda b: (atoms[b[0]][3] + atoms[b[1]][3]) / 2
    B = sorted(bonds, key=lambda b: (b[2] == 5, depth(b)))          # Keile nach vorn, sonst hinten zuerst
    fi = next(k for k, b in enumerate(B) if {b[0], b[1]} == set(fuse))
    templates.append({'name': name, 'aliases': aliases, 'data': {
        'atoms': A, 'bonds': [{'id1': ids[i], 'id2': ids[j], 'type': t} for i, j, t in B], 'fuse': fi, 'refLen': ref}})


# --- Sessel (klassische Ansicht: Spitzen links unten, rechts oben) ---
chair, Pc = embed('C1CCCCC1')
Pc = frame_ring(Pc, ring=[0, 1, 2, 3, 4, 5], xa=[0], xb=[3], upatom=3)
kc = 1.0 / heavy_bond_len(chair, Pc)
atoms, bonds = project(chair, Pc, (16, 0))
emit('Cyclohexane (chair)', ['chair', 'Sessel', 'Cyclohexan'], atoms, bonds, fuse=(4, 5), root=0)

# Sessel mit allen H (axial/äquatorial), etwas gedreht und größer
chH, PH = embed('C1CCCCC1', keepH=True)
PH = lengthen_h(chH, frame_ring(PH, ring=[0, 1, 2, 3, 4, 5], xa=[0], xb=[3], upatom=3))
atoms, bonds = project(chH, PH, (10, 10), k=kc)
emit('Cyclohexane chair with H', ['axial', 'equatorial', 'Sessel', 'chair H'], atoms, bonds, fuse=(4, 5), root=0, ref=40)

# Wanne: ideale Koordinaten, C2, C3, C5, C6 in einer Ebene, beide Spitzen oben
PB = np.array([[-1, 0.5, 0], [-0.5, 0, 0.866], [0.5, 0, 0.866], [1, 0.5, 0], [0.5, 0, -0.866], [-0.5, 0, -0.866]])
PB = PB - PB.mean(0); QB = PB @ R(20, 0).T; kb = 1 / np.linalg.norm(PB[0] - PB[1])
emit('Cyclohexane (boat)', ['boat', 'Wanne'], [('C', q[0] * kb, -q[1] * kb, q[2] * kb) for q in QB],
     [(i, (i + 1) % 6, 1) for i in range(6)], fuse=(4, 5), root=0)

# trans-Decalin: zweiter Sessel = erster, verschoben um A2 - A0 (Diamantgitter); gemeinsam: A2, A3
PD = np.vstack([Pc, Pc[1:5] + (Pc[2] - Pc[0])])                    # 6..9 = verschobene A1..A4
QD = (PD - PD.mean(0)) @ R(16, 0).T
bondsD = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 0), (2, 6), (6, 7), (7, 8), (8, 9), (9, 3)]
emit('trans-Decalin (chairs)', ['decalin', 'Decalin', 'bicyclo[4.4.0]decane'],
     [('C', q[0] * kc, -q[1] * kc, q[2] * kc) for q in QD], [(i, j, 1) for i, j in bondsD], fuse=(4, 5), root=0)

# --- Käfige ---
m, P = embed('C1CC2CCC1C2')                                         # Brückenköpfe 2, 5; Methylenbrücke 6
atoms, bonds = project(m, frame_axes(P, x=(2, 5), up=[6]), (16, 6))
emit('Norbornane', ['bicyclo[2.2.1]heptane', 'Norbornan', 'norbornene'], atoms, bonds, fuse=(3, 4), root=2)

m, P = embed('C1CC2CCC1CC2')                                        # Brückenköpfe 2, 5
atoms, bonds = project(m, frame_axes(P, x=(2, 5), up=[0, 1]), (40, 0))
emit('Bicyclo[2.2.2]octane', ['bco', 'DABCO', 'quinuclidine', 'Bicyclooctan'], atoms, bonds, fuse=(6, 7), root=2)

m, P = embed('C1C2CC1C2')                                           # Brückenköpfe 1, 3
atoms, bonds = project(m, frame_axes(P, x=(1, 3), up=[0], roll=30), (15, 0))
emit('Bicyclo[1.1.1]pentane', ['BCP', 'Bicyclopentan', 'propellane'], atoms, bonds, fuse=(0, 1), root=1)

m, P = embed('C12C3C4C1C5C2C3C45')
atoms, bonds = project(m, frame_cube(m, P), (20, 25))
emit('Cubane', ['Cuban', 'cube'], atoms, bonds, fuse=(0, 1), root=0)

# Adamantan: Lehrbuchzeichnung (gleich lange Bindungen, vordere Brücke als Keile, beide breit an der vorderen CH2,
# hintere Bindung unterbrochen)
pts = {1: (378, 195), 2: (507, 122), 3: (610, 228), 4: (305, 322), 5: (413, 425), 6: (518, 437),
       7: (450, 570), 8: (645, 370), 9: (410, 335), 10: (540, 352)}
depth = {1: 0, 2: -0.3, 3: -0.3, 4: 0.2, 5: 0.2, 6: 0.6, 7: 0.6, 8: 0.2, 9: 0.8, 10: -0.8}
s = 1 / 147.0; cx = sum(p[0] for p in pts.values()) / 10; cy = sum(p[1] for p in pts.values()) / 10
atomsA = [('C', (pts[i][0] - cx) * s, (pts[i][1] - cy) * s, depth[i]) for i in range(1, 11)]
bA = [(1, 2, 1), (2, 3, 1), (1, 4, 1), (4, 5, 1), (3, 10, 1), (10, 5, 1), (5, 7, 1), (7, 6, 1), (3, 8, 1), (8, 6, 1), (1, 9, 5), (6, 9, 5)]
emit('Adamantane', ['Adamantan', 'adamantyl', 'diamondoid'], atomsA, [(i - 1, j - 1, t) for i, j, t in bA], fuse=(0, 1), root=2)

# beta-D-Glucopyranose (4C1): C4 links oben, C1 rechts unten, Ring-O hinten rechts
m, P = embed('OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@@H]1O')
atoms, bonds = project(m, frame_ring(P, ring=[2, 3, 4, 6, 8, 10], xa=[10], xb=[4], upatom=10), (20, 0))
emit('β-D-Glucopyranose (chair)', ['glucose', 'Glucose', 'sugar', 'Zucker', 'pyranose'], atoms, bonds, fuse=(2, 3), root=4, ref=44)


# --- TypeScript schreiben ---
num = lambda v: '%g' % v
lines = ['// src/templates-3d.ts – erzeugt von scripts/templates_3d.py, nicht von Hand ändern.',
         '// Perspektivische Vorlagen: RDKit-Geometrie, orthografisch projiziert (z = Tiefe, Bindungen von hinten nach vorn,',
         '// die spätere Bindung unterbricht kreuzende frühere). Adamantan nach einer üblichen Lehrbuchzeichnung.',
         'import type { TemplateData } from "./templates";', '',
         'export const TEMPLATES_3D: { name: string; aliases: string[]; data: TemplateData }[] = [']
for t in templates:
    d = t['data']
    atoms = ', '.join('{ id: %d, element: "%s", x: %s, y: %s, z: %s }' % (a['id'], a['element'], num(a['x']), num(a['y']), num(a['z'])) for a in d['atoms'])
    bonds = ', '.join('{ id1: %d, id2: %d, type: %d }' % (b['id1'], b['id2'], b['type']) for b in d['bonds'])
    lines += ['    {', '        name: %s, aliases: %s,' % (json.dumps(t['name'], ensure_ascii=False), json.dumps(t['aliases'], ensure_ascii=False)),
              '        data: { fuse: %d, refLen: %s,' % (d['fuse'], num(d['refLen'])),
              '            atoms: [%s],' % atoms, '            bonds: [%s] },' % bonds, '    },']
lines.append('];')
with open(OUT, 'w') as f: f.write('\n'.join(lines) + '\n')
print(f'{len(templates)} templates -> {os.path.normpath(OUT)}')
