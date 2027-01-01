# macrocycle_2d.py
# Ringform für Makrozyklen, bei der die Substituenten (C=O, Me, OH …) nach außen zeigen.
# CoordGen legt große Ringe auf ein Wabengitter, achtet aber nicht darauf, was dabei ins Ringinnere ragt. Hier wird der
# Ring als Folge von ±60°-Knicken gesucht: An Atomen mit Substituent zeigt die Ecke nach außen (+), E/Z der
# Ringdoppelbindungen legt fest, ob zwei Nachbarn gleich (cis) oder entgegengesetzt (trans) knicken.
# Die Form dient danach als Vorgabe (coordMap), den Rest zeichnet RDKit.
from math import cos, sin, pi, hypot, sqrt
from rdkit import Chem
from rdkit.Chem import rdDepictor
from rdkit.Geometry import Point2D

MIN_RING = 10
MAX_NODES = 150000      # Suchschritte; große Ringe (Cyclosporin) haben zu viele freie Atome für alle Formen
BOND = 1.5

def macro_rings(mol):
    return [list(r) for r in mol.GetRingInfo().AtomRings() if len(r) >= MIN_RING]

def _inside(pts, x, y):
    k = False
    for i in range(len(pts)):
        (ax, ay), (bx, by) = pts[i], pts[i - 1]
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            k = not k
    return k

def inward(mol):
    # Gewicht der Substituenten, die in einen Makrozyklus zeigen (Carbonyle stören am meisten)
    c = mol.GetConformer()
    total = 0
    for ring in macro_rings(mol):
        members = set(ring)
        pts = [(c.GetAtomPosition(i).x, c.GetAtomPosition(i).y) for i in ring]
        for i, (x, y) in zip(ring, pts):
            for b in mol.GetAtomWithIdx(i).GetBonds():
                o = b.GetOtherAtomIdx(i)
                if o in members:
                    continue
                q = c.GetAtomPosition(o)
                if _inside(pts, x + 0.15 * (q.x - x), y + 0.15 * (q.y - y)):
                    total += 2 if b.GetBondType() == Chem.BondType.DOUBLE else 1
    return total

def clashes(mol):
    # Nicht gebundene Atome, die fast aufeinander liegen (unter 0,6 Bindungslängen)
    c = mol.GetConformer()
    n = mol.GetNumAtoms()
    p = [c.GetAtomPosition(i) for i in range(n)]
    ls = sorted(hypot(p[b.GetBeginAtomIdx()].x - p[b.GetEndAtomIdx()].x, p[b.GetBeginAtomIdx()].y - p[b.GetEndAtomIdx()].y) for b in mol.GetBonds())
    lim = 0.6 * (ls[len(ls) // 2] if ls else BOND)
    return sum(1 for i in range(n) for j in range(i) if abs(p[i].x - p[j].x) < lim and hypot(p[i].x - p[j].x, p[i].y - p[j].y) < lim
               and not mol.GetBondBetweenAtoms(i, j))

def _constraints(mol, ring):
    # want[i]: Gewicht des Substituenten an Ringatom i; sp[i]: linear; rel[i]: +1/-1, wenn i und i+1 gleich/entgegengesetzt knicken.
    # None, wenn ein anderer Ring mehr als eine Bindung mit dem Makrozyklus teilt (überbrückt: CoordGen überlassen)
    n, members = len(ring), set(ring)
    at = {a: i for i, a in enumerate(ring)}
    want, sp, rel = [0] * n, [False] * n, [0] * n
    for other in mol.GetRingInfo().AtomRings():
        shared = [a for a in other if a in members]
        if set(other) == members or not shared:
            continue
        if len(shared) > 2:
            return None
        if len(shared) == 2:
            i, j = at[shared[0]], at[shared[1]]
            if (i - j) % n not in (1, n - 1):
                return None
            want[i] = want[j] = 4                       # anelliert: der kleine Ring gehört nach außen
    for i, a in enumerate(ring):
        atom = mol.GetAtomWithIdx(a)
        for b in atom.GetBonds():
            o = b.GetOtherAtomIdx(a)
            if o not in members and want[i] < 4:
                want[i] = max(want[i], 2 if b.GetBondType() == Chem.BondType.DOUBLE else 1)
        nxt = ring[(i + 1) % n]
        bond = mol.GetBondBetweenAtoms(a, nxt)
        if bond.GetBondType() == Chem.BondType.TRIPLE:
            sp[i] = sp[(i + 1) % n] = True
        st = bond.GetStereo()
        if st in (Chem.BondStereo.STEREOE, Chem.BondStereo.STEREOZ):
            # Bezugsatome: liegen beide im Ring oder beide außerhalb, gilt Z = cis im Ring, sonst umgekehrt
            s0, s1 = list(bond.GetStereoAtoms())
            out = (s0 not in (ring[i - 1], ring[(i + 2) % n])) + (s1 not in (ring[i - 1], ring[(i + 2) % n]))
            cis = (st == Chem.BondStereo.STEREOZ) == (out != 1)
            rel[i] = 1 if cis else -1
    return want, sp, rel

def _walk(want, sp, rel, net_goal):
    # Alle Knickfolgen mit dieser Summe per Tiefensuche, günstige Richtung zuerst; Ergebnis: [(Strafe, Knicke)].
    # Nur die Summe 6 passt genau aufs Wabengitter; sonst verteilt sich der Rest zu 360° gleichmäßig auf die Ecken
    n = len(want)
    found, nodes, best, turns = [], [0], [1e9], [0] * n
    extra = (2 * pi - net_goal * pi / 3) / n

    def step(i, x, y, d, net, pen, pts):
        nodes[0] += 1
        if nodes[0] > MAX_NODES or pen > best[0] + 1:
            return
        if i == n:
            if hypot(x, y) < 1.6 and not (rel[n - 1] and turns[n - 1] * turns[0] != rel[n - 1]):
                found.append((pen, list(turns)))
                best[0] = min(best[0], pen)
            return
        if hypot(x, y) > (n - i) + 1.6:
            return
        if any(abs(px - x) < 0.8 and hypot(px - x, py - y) < 0.8 for px, py in pts[:-1]):      # Ring kreuzt sich
            return
        options = (0,) if sp[i] else (turns[i - 1] * rel[i - 1],) if i > 0 and rel[i - 1] else (1, -1)
        rest = n - i - 1
        for t in options:
            if not net + t - rest <= net_goal <= net + t + rest:
                continue
            turns[i] = t
            nd = d + t * pi / 3 + extra
            step(i + 1, x + cos(nd), y + sin(nd), nd, net + t, pen + (want[i] if t < 0 else 0), pts + [(x, y)])
        turns[i] = 0

    step(0, 0.0, 0.0, 0.0, 0, 0, [])
    return found

def _shape(turns):
    n = len(turns)
    extra = (2 * pi - sum(turns) * pi / 3) / n
    x = y = d = 0.0
    pts = []
    for t in turns:
        pts.append([x, y])
        d += t * pi / 3 + extra
        x += cos(d)
        y += sin(d)
    return pts

def _relax(pts, sp, steps=250):
    # Lücke schließen, Bindungen und Winkel ausgleichen; Rückgabe: wie stark es danach noch verzogen ist
    n = len(pts)
    pairs = [(i, (i + 1) % n, 1.0, 0.4, False) for i in range(n)]
    pairs += [((i - 1) % n, (i + 1) % n, 2.0 if sp[i] else sqrt(3), 0.12, False) for i in range(n)]
    pairs += [(i, j, 1.7, 0.1, True) for i in range(n) for j in range(i + 3, n) if (i - j) % n > 2]
    for _ in range(steps):
        f = [[0.0, 0.0] for _ in range(n)]
        for i, j, target, k, push in pairs:
            dx, dy = pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]
            if push and (abs(dx) >= target or abs(dy) >= target):
                continue
            l = hypot(dx, dy) or 1e-6
            if push and l >= target:
                continue
            s = k * (l - target) / l
            f[i][0] += s * dx; f[i][1] += s * dy; f[j][0] -= s * dx; f[j][1] -= s * dy
        for p, q in zip(pts, f):
            p[0] += q[0]; p[1] += q[1]
    dist = lambda i, j: hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1])
    return sum((dist(i, j) - t) ** 2 * (1 if push else 4) for i, j, t, _k, push in pairs if not push or dist(i, j) < t)

def _signs(pts):
    # Ecke nach außen (+1) oder nach innen (-1)? Nach dem Ausgleichen neu bestimmt
    n = len(pts)
    area = sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in range(n))
    out = []
    for i in range(n):
        (ax, ay), (bx, by), (cx, cy) = pts[i - 1], pts[i], pts[(i + 1) % n]
        out.append(1 if ((bx - ax) * (cy - by) - (by - ay) * (cx - bx)) * area > 0 else -1)
    return out

def _out(pts, i, sign):
    # Richtung der Substituenten an Ecke i (Winkelhalbierende der größeren Lücke)
    n = len(pts)
    ax, ay = pts[i - 1][0] - pts[i][0], pts[i - 1][1] - pts[i][1]
    bx, by = pts[(i + 1) % n][0] - pts[i][0], pts[(i + 1) % n][1] - pts[i][1]
    la, lb = hypot(ax, ay) or 1, hypot(bx, by) or 1
    dx, dy = -(ax / la + bx / lb), -(ay / la + by / lb)
    l = hypot(dx, dy)
    return (dx / l, dy / l) if l > 0.05 else (ay / la * sign, -ax / la * sign)

def _crowding(pts, turns, want):
    # Substituenten dürfen sich nicht treffen; offene, runde Ringe zählen mehr als zerklüftete
    n = len(pts)
    subs = []
    for i in range(n):
        if want[i]:
            dx, dy = _out(pts, i, turns[i])
            subs.append((i, pts[i][0] + dx, pts[i][1] + dy))
    bad = 0.0
    for k, (i, x, y) in enumerate(subs):
        bad += sum(2 for j, (px, py) in enumerate(pts) if j != i and hypot(px - x, py - y) < 0.9)
        for _j, qx, qy in subs[:k]:
            d = hypot(qx - x, qy - y)
            bad += 3 if d < 0.5 else 1.5 if d < 1.05 else 0
    area = abs(sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in range(n))) / 2
    return bad - 0.06 * area

def ring_shapes(mol, ring, count=8):
    # Die besten Ringformen: [(Atome in Ringreihenfolge, Punkte)]
    c = _constraints(mol, ring)
    if c is None:
        return []
    want, sp, rel = c
    n = len(ring)
    # vor dem Startatom darf keine festgelegte Doppelbindung liegen
    start = max(range(n), key=lambda i: (rel[i - 1] == 0, want[i]))
    turn = lambda v: v[start:] + v[:start]
    want, sp, rel, order = turn(want), turn(sp), turn(rel), turn(ring)
    ranked = []
    for goal in ((6, 4, 8) if (n - sum(sp)) % 2 == 0 else (5, 7)):
        found = sorted(_walk(want, sp, rel, goal), key=lambda f: f[0])[:150]
        rough = sorted(((pen + _crowding(pts, turns, want), turns) for pen, turns in found for pts in [_shape(turns)]), key=lambda r: r[0])
        for _score, turns in rough[:25]:
            pts = _shape(turns)
            strain = _relax(pts, sp)
            signs = _signs(pts)
            if any(r and s and signs[i] * signs[(i + 1) % n] != r for i, (r, s) in enumerate(zip(rel, turns))):
                continue
            pen = sum(w for w, s in zip(want, signs) if s < 0)
            ranked.append((pen + _crowding(pts, signs, want) + 0.7 * strain, pts))
    ranked.sort(key=lambda r: r[0])
    return [(order, pts) for _s, pts in ranked[:count]]

def _fixed(mol, ring, pts):
    # Vorgabe für RDKit: Ringatome, die ersten Atome der Substituenten und anellierte kleine Ringe (sonst legt RDKit sie mal hinein)
    members, at = set(ring), {a: i for i, a in enumerate(ring)}
    pos = {a: (x * BOND, y * BOND) for a, (x, y) in zip(ring, pts)}
    signs = _signs(pts)
    for other in mol.GetRingInfo().AtomRings():
        shared = [a for a in other if a in members]
        if len(shared) != 2 or set(other) == members:
            continue
        k = len(other)
        s = other.index(shared[0])
        loop = list(other[s:] + other[:s])
        if loop[1] != shared[1]:
            loop = [loop[0]] + loop[:0:-1]
        (ax, ay), (bx, by) = pos[loop[0]], pos[loop[1]]
        ox, oy = _out(pts, at[loop[0]], signs[at[loop[0]]])
        side = 1 if (bx - ax) * oy - (by - ay) * ox > 0 else -1
        x, y, dx, dy = bx, by, bx - ax, by - ay
        for a in loop[2:]:
            w = side * 2 * pi / k
            dx, dy = dx * cos(w) - dy * sin(w), dx * sin(w) + dy * cos(w)
            x, y = x + dx, y + dy
            pos.setdefault(a, (x, y))
    for i, a in enumerate(ring):
        subs = [b.GetIdx() for b in mol.GetAtomWithIdx(a).GetNeighbors() if b.GetIdx() not in members]
        if not subs or any(o in pos for o in subs):
            continue
        ox, oy = _out(pts, i, signs[i])
        spread = [0.0] if len(subs) == 1 else [-0.7, 0.7]
        for o, w in zip(subs, spread):
            pos[o] = (pos[a][0] + BOND * (ox * cos(w) - oy * sin(w)), pos[a][1] + BOND * (ox * sin(w) + oy * cos(w)))
    return pos

def candidates(mol):
    # Layouts mit vorgegebener Form des größten Makrozyklus, jeweils als Conformer
    rings = sorted(macro_rings(mol), key=len, reverse=True)
    if not rings:
        return
    rdDepictor.SetPreferCoordGen(False)
    for ring, pts in ring_shapes(mol, rings[0]):
        m = Chem.Mol(mol)
        fixed = {a: Point2D(x, y) for a, (x, y) in _fixed(mol, ring, pts).items()}
        rdDepictor.Compute2DCoords(m, coordMap=fixed, canonOrient=False, nFlipsPerSample=3, nSample=60, sampleSeed=7)
        yield Chem.Conformer(m.GetConformer())
