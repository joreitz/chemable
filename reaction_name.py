# reaction_name.py
# Benennt eine gezeichnete Reaktion: welches benannte Reaktionsmuster macht aus den Edukten genau dieses Produkt?
#
# Der Abgleich läuft über den Graphen, nicht über Text. Jedes Muster (Reaktions-SMARTS aus data/named-reactions.yaml)
# wird vorwärts auf die gezeichneten Moleküle angewendet; ein Treffer zählt nur, wenn dabei wirklich das gezeichnete
# Produkt herauskommt. Damit gibt es keine Rateschritte, und nebenbei fällt ab, welche Atome das Muster beansprucht
# (der Kern) und welche Bindungen neu sind oder brechen. Alles andere am Molekül ist Rest und bleibt unangetastet.
#
# Eingabe und Ausgabe sind JSON, siehe run(). Atomindizes sind RDKit-Indizes, also die Reihenfolge der SMILES,
# die die App geschickt hat; die Zuordnung zu ihren Atom-IDs macht src/chemistry/named-reaction.ts.
import itertools
import time

from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem

RDLogger.DisableLog("rdApp.*")

BUDGET = 8.0        # Sekunden, danach wird abgebrochen und zurückgegeben, was da ist
MAX_PRODUCTS = 50   # pro Muster und Eduktkombination
MAX_REACTANTS = 3   # Muster mit mehr Edukten sind selten und blähen die Kombinatorik auf


def _flat(mol):
    """Kanonischer SMILES ohne Stereochemie: der Vergleich soll an einem fehlenden Keil nicht scheitern."""
    try:
        return Chem.MolToSmiles(mol, isomericSmiles=False)
    except Exception:
        return None


def _clean(mol):
    """Ein von RunReactants erzeugtes Molekül absichern, ohne die Atomeigenschaften zu verlieren."""
    try:
        m = Chem.Mol(mol)
        Chem.SanitizeMol(m)
        return m
    except Exception:
        return None


def _combos(pool, n):
    """Geordnete Eduktkombinationen für ein Muster mit n Edukten, dazu die Selbstkondensation."""
    if n == 1:
        return [(m,) for m in pool]
    if n > len(pool):
        return [tuple([pool[0]] * n)] if len(pool) == 1 else []
    out = list(itertools.permutations(pool, n))
    if n == 2:
        out += [(m, m) for m in pool]
    return out


def _origins(prod):
    """Woher stammt jedes Produktatom? (Index des Edukts, Atomindex dort). Kernatome trägt RDKit als old_mapno."""
    origin, core = {}, set()
    for at in prod.GetAtoms():
        d = at.GetPropsAsDict()
        ri, ai = d.get("react_idx"), d.get("react_atom_idx")
        if ri is not None and ai is not None:
            origin[at.GetIdx()] = (ri, ai)
        if "old_mapno" in d:
            core.add(at.GetIdx())
    return origin, core


def _changes(prod, reacts, origin, core):
    """Neue und gebrochene Bindungen am Reaktionszentrum, dazu die Kernatome je Edukt."""
    back = {v: k for k, v in origin.items()}          # (Edukt, Atom) -> Atom im Produkt
    formed, broken, order = [], [], []
    for b in prod.GetBonds():
        i, j = b.GetBeginAtomIdx(), b.GetEndAtomIdx()
        oi, oj = origin.get(i), origin.get(j)
        if oi is None or oj is None:
            continue                                   # Atom kam erst mit dem Muster dazu
        if oi[0] != oj[0]:
            formed.append((i, j))                      # verbindet zwei verschiedene Edukte
            continue
        rb = reacts[oi[0]].GetBondBetweenAtoms(oi[1], oj[1])
        if rb is None:
            formed.append((i, j))
        elif rb.GetBondType() != b.GetBondType():
            order.append((i, j))
    core_r = {}
    for ri, r in enumerate(reacts):
        stays = {ai for (rj, ai) in origin.values() if rj == ri}
        gone, here = [], set()
        for b in r.GetBonds():
            i, j = b.GetBeginAtomIdx(), b.GetEndAtomIdx()
            if i in stays and j in stays:
                pi, pj = back.get((ri, i)), back.get((ri, j))
                if pi is not None and pj is not None and prod.GetBondBetweenAtoms(pi, pj) is None:
                    gone.append((i, j))
            elif (i in stays) != (j in stays):
                gone.append((i, j))                    # ein Atom bleibt, das andere fällt weg (z. B. C-Br)
                here.add(i if j in stays else j)
        keep = [(i, j) for i, j in gone if back.get((ri, i)) in core or back.get((ri, j)) in core or i in here or j in here]
        if keep:
            broken.append((ri, keep))
        atoms = sorted({ai for (rj, ai) in origin.values() if rj == ri and back[(rj, ai)] in core} | here)
        if atoms:
            core_r[ri] = atoms
    return formed, broken, order, core_r


def _groups(patterns, reacts, prods):
    """Was ist an funktionellen Gruppen verschwunden und was dazugekommen? Auffangnetz, wenn kein Name passt."""
    def count(mols):
        out = {}
        for name, patt in patterns:
            n = sum(len(m.GetSubstructMatches(patt, uniquify=True)) for m in mols)
            if n:
                out[name] = out.get(name, 0) + n
        return out
    a, b = count(reacts), count(prods)
    lost = [(n, a[n] - b.get(n, 0)) for n in a if a[n] > b.get(n, 0)]
    gained = [(n, b[n] - a.get(n, 0)) for n in b if b[n] > a.get(n, 0)]
    key = lambda t: (-t[1], t[0])
    return [n for n, _ in sorted(lost, key=key)[:6]], [n for n, _ in sorted(gained, key=key)[:6]]


def run(query):
    """query: {templates, groups, molecules:[{id, role: reactant|reagent|product, smiles}], limit}"""
    t0 = time.time()
    mols = []
    for m in query.get("molecules", []):
        mol = Chem.MolFromSmiles(m.get("smiles", ""))
        if mol is None:
            continue
        mols.append({"id": m["id"], "role": m.get("role", "reactant"), "mol": mol,
                     "flat": _flat(mol), "iso": Chem.MolToSmiles(mol)})
    pool = [m for m in mols if m["role"] != "product"]
    targets = [m for m in mols if m["role"] == "product"]
    if not pool or not targets:
        return {"hits": [], "error": "A reaction needs at least one structure on each side of the arrow."}

    patterns = []
    for g in query.get("groups", []):
        p = Chem.MolFromSmarts(g["pattern"])
        if p is not None:
            patterns.append((g["name"], p))
    lost, gained = _groups(patterns, [m["mol"] for m in pool], [m["mol"] for m in targets])

    best, scanned, partial = {}, 0, False
    for t in query.get("templates", []):
        if time.time() - t0 > BUDGET:
            partial = True
            break
        try:
            rxn = AllChem.ReactionFromSmarts(t["smirks"])
            rxn.Initialize()
        except Exception:
            continue
        n = rxn.GetNumReactantTemplates()
        if n > MAX_REACTANTS:
            continue
        scanned += 1
        for combo in _combos(pool, n):
            try:
                sets = rxn.RunReactants(tuple(c["mol"] for c in combo), maxProducts=MAX_PRODUCTS)
            except Exception:
                continue
            for s in sets:
                if not s:
                    continue
                prod = _clean(s[0])
                if prod is None:
                    continue
                fl = _flat(prod)
                hit = next((tg for tg in targets if tg["flat"] == fl), None)
                if hit is None:
                    continue
                reacts = [c["mol"] for c in combo]
                origin, core = _origins(s[0])
                formed, broken, order, core_r = _changes(prod, reacts, origin, core)
                match = prod.GetSubstructMatch(hit["mol"])
                gen2drawn = {g: i for i, g in enumerate(match)}
                used, seen = [], set()
                for ri, c in enumerate(combo):
                    if c["id"] in seen:
                        continue
                    seen.add(c["id"])
                    used.append({"id": c["id"], "core": core_r.get(ri, [])})
                entry = {
                    "name": t["name"],
                    "own": bool(t.get("own")),
                    "used": used,
                    "product": {"id": hit["id"], "core": sorted(gen2drawn[g] for g in core if g in gen2drawn)},
                    "formed": [{"a": gen2drawn[i], "b": gen2drawn[j]} for i, j in formed
                               if i in gen2drawn and j in gen2drawn],
                    "order": [{"a": gen2drawn[i], "b": gen2drawn[j]} for i, j in order
                              if i in gen2drawn and j in gen2drawn],
                    "broken": [{"id": combo[ri]["id"], "bonds": [{"a": i, "b": j} for i, j in bs]}
                               for ri, bs in broken],
                    "stereo": Chem.MolToSmiles(prod) == hit["iso"],
                    "partners": len(seen),
                }
                score = (len(seen), entry["stereo"], sum(len(u["core"]) for u in used))
                old = best.get(t["name"])
                if old is None or score > old[0]:
                    best[t["name"]] = (score, entry)
                break

    hits = [e for _, e in sorted(best.values(), key=lambda x: (-x[0][0], not x[0][1], -x[0][2], x[1]["name"]))]
    return {"hits": hits[:query.get("limit", 12)], "more": max(0, len(hits) - query.get("limit", 12)),
            "changed": {"lost": lost, "gained": gained},
            "scanned": scanned, "partial": partial, "ms": int((time.time() - t0) * 1000)}
