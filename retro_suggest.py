# retro_suggest.py
# "Suggest precursors": Welche Bindung im gezeichneten Zielmolekül lässt sich mit einer benannten Reaktion knüpfen,
# und welche zwei Bausteine braucht man dazu?
#
# Die umgekehrte Richtung zu reaction_name.py: jedes Muster aus data/named-reactions.yaml wird rückwärts auf das Ziel
# angewendet. Die Reste sind dabei geschenkt - RDKit nimmt jeden nicht markierten Nachbarn eines getroffenen Atoms
# automatisch in die passende Vorstufe mit, samt Ester, Ether, Ring und allem, was sonst dranhängt. Das Muster legt
# nur das Reaktionszentrum fest, der Rest des gezeichneten Moleküls fährt unverändert mit.
#
# Rückwärts entsteht aber viel Lärm: ein Ziel mit 20 Atomen liefert roh über 150 Vorschläge, darunter lauter
# "häng irgendwo am Ring eine Boronsäure an". Deshalb wird hart gefiltert:
#   1. nur Muster, die vorwärts zwei Bausteine zu einem Produkt verbinden (Funktionalisierungen sagen nichts),
#   2. die Schnittbindungen müssen das Ziel wirklich in so viele Teile zerlegen, wie es Vorstufen gibt
#      (sonst ist es ein Ringartefakt: der Schnitt trennt nichts),
#   3. kein Platzhalteratom, kein Radikal, keine kaputte Valenz, keine Abfrage-Bindung in einer Vorstufe,
#   4. jede Vorstufe muss mindestens eine bekannte funktionelle Gruppe tragen und ein echter Baustein sein,
#   5. die Gegenprobe: dasselbe Muster muss vorwärts aus genau diesen Vorstufen wieder das Ziel liefern.
# Schritt 5 knüpft an reaction_name.py an - wer die Vorstufen einfügt und "Name reaction" laufen lässt, bekommt
# denselben Namen zurück. Was übrig bleibt, wird nach Schnitt und Vorstufenpaar zusammengefasst und sortiert.
#
# Der Score ist eine Heuristik aus fünf nachvollziehbaren Teilen (siehe _score), keine Ausbeutevorhersage.
# Ob der Schritt sterisch und elektronisch wirklich geht, entscheidet am Ende die Chemikerin.
import itertools
import re
import time

from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem

RDLogger.DisableLog("rdApp.*")

BUDGET = 12.0        # Sekunden für die ganze Suche, danach wird zurückgegeben, was da ist
MAX_CUTS = 40        # Rückschnitte je Muster
MAX_ROUTES = 600     # danach wird nicht mehr gesammelt
MIN_PIECE = 3        # Schweratome, ab denen eine Vorstufe als Baustein zählt
MAX_TARGET = 120     # größere Ziele werden nicht durchsucht

# Elemente, die in gewöhnlichen Laborreagenzien vorkommen. Alles andere (Sn, Hg, Zn, Mg, Li …) ist echte Chemie,
# aber als Vorschlag zweite Wahl - das kostet Punkte und wird in der Oberfläche benannt.
ORDINARY = {"B", "C", "N", "O", "F", "Si", "P", "S", "Cl", "Br", "I"}

# Eine Atomliste im Muster ([Cl,Br,I]) hat kein festes Element; RDKit erzeugt daraus ein Platzhalteratom.
# Darum wird sie vorher auf einen Vertreter festgelegt - Br als das übliche Halogen in Kupplungen, O vor S und N.
_PREFER = ["Br", "Cl", "I", "F", "O", "C", "N", "S", "c", "n", "P", "Li", "Na"]
_NUM = {"#5": "B", "#6": "C", "#7": "N", "#8": "O", "#9": "F", "#14": "Si", "#15": "P",
        "#16": "S", "#17": "Cl", "#35": "Br", "#53": "I"}
_LIST = re.compile(r"\[((?:[A-Za-z]{1,2}|#\d+)(?:,(?:[A-Za-z]{1,2}|#\d+))+)((?:;[^\]]*)?)\]")


def _concrete(smarts):
    """[Cl,Br,I] -> [Br]: mehrdeutige Atomlisten auf je einen Vertreter festlegen."""
    def pick(m):
        items = [_NUM.get(x, x) for x in m.group(1).split(",")]
        for p in _PREFER:
            if p in items:
                return "[" + p + m.group(2) + "]"
        return "[" + items[0] + m.group(2) + "]"
    return _LIST.sub(pick, smarts)


def _precursor(mol):
    """Eine erzeugte Vorstufe absichern. None, wenn sie nichts taugt."""
    try:
        m = Chem.Mol(mol)
        Chem.SanitizeMol(m)
    except Exception:
        return None
    for a in m.GetAtoms():
        if a.GetAtomicNum() == 0:
            return None                                    # Platzhalter: das Muster legt dieses Atom nicht fest
        if a.GetNumRadicalElectrons():
            return None                                    # kaputte Valenz
    if m.GetNumHeavyAtoms() < MIN_PIECE:
        return None
    # Mancher Vorstufe bleibt eine Abfrage aus dem Muster erhalten, etwa eine beliebige Bindung. Die schreibt RDKit
    # als "~" in den SMILES und liest sie auch wieder ein - ein Molekül ist das trotzdem nicht.
    if any(b.GetBondType() == Chem.BondType.UNSPECIFIED for b in m.GetBonds()):
        return None
    try:
        if Chem.MolFromSmiles(Chem.MolToSmiles(m)) is None:
            return None
    except Exception:
        return None
    _settle_halide(m)
    return m


def _settle_halide(m):
    """Das Muster lässt das Halogen offen ([Cl,Br,I]), oben ist Brom gesetzt. Am Säure- und Sulfonylhalogenid ist
    aber das Chlorid die käufliche Form, also wird dort nachgebessert. Vorwärts passt beides ins Muster."""
    for a in m.GetAtoms():
        if a.GetAtomicNum() != 35 or a.GetDegree() != 1 or a.HasProp("react_atom_idx"):
            continue                                       # vom Ziel mitgebracht: nicht anfassen
        n = a.GetNeighbors()[0]
        twin = sum(1 for b in n.GetBonds()
                   if b.GetBondType() == Chem.BondType.DOUBLE and b.GetOtherAtom(n).GetSymbol() == "O")
        if (n.GetSymbol() == "C" and twin >= 1) or (n.GetSymbol() == "S" and twin >= 2):
            a.SetAtomicNum(17)


def _verify(fwd, smiles, flat_target):
    """Die Probe aufs Exempel: liefert dasselbe Muster vorwärts aus genau diesen Vorstufen wieder das Ziel?"""
    mols = [Chem.MolFromSmiles(s) for s in smiles]
    if any(m is None for m in mols):
        return False
    for order in itertools.permutations(mols):
        try:
            sets = fwd.RunReactants(order, maxProducts=MAX_CUTS)
        except Exception:
            continue
        for s in sets:
            if not s:
                continue
            try:
                m = Chem.Mol(s[0])
                Chem.SanitizeMol(m)
            except Exception:
                continue
            if Chem.MolToSmiles(m, isomericSmiles=False) == flat_target:
                return True
    return False


def _route(target, parts, groups):
    """Aus einem Rückschnitt eine Route machen, oder None, wenn einer der Filter greift."""
    mols = []
    for p in parts:
        m = _precursor(p)
        if m is None:
            return None
        mols.append(m)
    if len(mols) < 2:
        return None

    # Welches Atom des Ziels landet in welcher Vorstufe? RDKit vermerkt die Herkunft an den Atomen.
    where = {}
    for pi, m in enumerate(mols):
        for a in m.GetAtoms():
            d = a.GetPropsAsDict()
            if "react_atom_idx" in d:
                where.setdefault(int(d["react_atom_idx"]), pi)
    if len(where) != target.GetNumAtoms():
        return None                                        # Atome des Ziels gehen unterwegs verloren
    if len(set(where.values())) != len(mols):
        return None                                        # eine Vorstufe hängt gar nicht am Ziel

    cut = sorted({(min(i, j), max(i, j)) for b in target.GetBonds()
                  for i, j in [(b.GetBeginAtomIdx(), b.GetEndAtomIdx())] if where[i] != where[j]})
    if not cut:
        return None

    # Der Schnitt muss das Ziel wirklich in so viele Teile zerlegen, wie es Vorstufen gibt. Sonst lag er in einem
    # Ring und trennt nichts - das sind die Artefakte, bei denen rückwärts plötzlich ein Ring aufgeht.
    rw = Chem.RWMol(target)
    for i, j in cut:
        rw.RemoveBond(i, j)
    if len(Chem.GetMolFrags(rw.GetMol())) != len(mols):
        return None

    if not all(any(m.HasSubstructMatch(q) for _, q in groups) for m in mols):
        return None                                        # eine Vorstufe trägt keine bekannte funktionelle Gruppe

    sizes = [m.GetNumHeavyAtoms() for m in mols]
    elements = {a.GetSymbol() for m in mols for a in m.GetAtoms()}
    order = sorted(range(len(mols)), key=lambda i: Chem.MolToSmiles(mols[i]))
    parts = [{"smiles": Chem.MolToSmiles(mols[i]),
              "atoms": sorted(k for k, v in where.items() if v == i),
              "added": mols[i].GetNumHeavyAtoms() - sum(1 for v in where.values() if v == i),
              "heavy": sizes[i]} for i in order]
    return {
        "cut": tuple(cut),
        "parts": parts,
        "balance": min(sizes) / max(sizes),
        "added": sum(p["added"] for p in parts),
        "unusual": sorted(elements - ORDINARY - {"H"}),
    }


def _score(route):
    """Plausibilität in fünf nachvollziehbaren Teilen, zusammen höchstens 100. Keine Ausbeutevorhersage.

    names    40  wie viele verschiedene benannte Reaktionen denselben Schnitt mit denselben Vorstufen vorschlagen
    balance  20  wie gleichmäßig das Ziel zerfällt (ein abgeschnittenes Methyl ist kein Baustein)
    simple   20  wie wenig das Muster an Reagenzatomen dazuerfindet: ein Bromid ist käuflich, ein Triflat
                 muss erst aus dem Phenol gemacht werden, ein Boronsäureester noch aufwendiger
    usual    10  nur gewöhnliche Elemente, also kein Sn, Hg, Zn, Mg …
    detail   10  das Muster legt das Reaktionszentrum genauer fest als nur "irgendein Kohlenstoff"
    """
    names = min(len(route["names"]), 4) / 4.0
    simple = max(0.0, min(1.0, 1.0 - max(0, route["added"] - 4) / 8.0))
    detail = min(route["detail"], 8) / 8.0
    usual = 0.0 if route["unusual"] else 1.0
    return round(40 * names + 20 * route["balance"] + 20 * simple + 10 * usual + 10 * detail)


def run(query):
    """query: {templates, groups, target:{id, smiles}, limit}"""
    t0 = time.time()
    target = Chem.MolFromSmiles(query.get("target", {}).get("smiles", ""))
    if target is None:
        return {"routes": [], "error": "Could not read the selected structure."}
    if target.GetNumAtoms() > MAX_TARGET:
        return {"routes": [], "error": f"The structure has more than {MAX_TARGET} atoms: pick a smaller target."}

    groups = []
    for g in query.get("groups", []):
        q = Chem.MolFromSmarts(g.get("pattern", ""))
        if q is not None:
            groups.append((g.get("name", ""), q))

    flat = Chem.MolToSmiles(target, isomericSmiles=False)
    found, scanned, partial, checked = {}, 0, False, {}
    for t in query.get("templates", []):
        if time.time() - t0 > BUDGET:
            partial = True
            break
        if len(found) >= MAX_ROUTES:
            partial = True
            break
        left, _, right = t.get("smirks", "").partition(">>")
        if "." not in left or "." in right:
            continue                                       # verbindet vorwärts nicht zwei Bausteine zu einem Produkt
        try:
            rxn = AllChem.ReactionFromSmarts(_concrete(right + ">>" + left))
            rxn.Initialize()
            fwd = AllChem.ReactionFromSmarts(t["smirks"])
            fwd.Initialize()
        except Exception:
            continue
        if rxn.GetNumReactantTemplates() != 1:
            continue
        detail = sum(rxn.GetProductTemplate(i).GetNumAtoms() for i in range(rxn.GetNumProductTemplates()))
        scanned += 1
        try:
            sets = rxn.RunReactants((target,), maxProducts=MAX_CUTS)
        except Exception:
            continue
        for s in sets:
            route = _route(target, s, groups)
            if route is None:
                continue
            smiles = tuple(p["smiles"] for p in route["parts"])
            # Gegenprobe je Muster und Vorstufenpaar, damit sie nur einmal läuft. Jeder Name in der Liste
            # hat sie bestanden, nicht nur der erste.
            ck = (t["smirks"], smiles)
            if ck not in checked:
                checked[ck] = _verify(fwd, smiles, flat)
            if not checked[ck]:
                continue
            old = found.get((route["cut"], smiles))
            if old is None:
                route["names"] = [t["name"]]
                route["detail"] = detail
                found[(route["cut"], smiles)] = route
            else:
                if t["name"] not in old["names"]:
                    old["names"].append(t["name"])
                old["detail"] = max(old["detail"], detail)

    routes = []
    for r in found.values():
        r["names"].sort()
        routes.append({"score": _score(r), "names": r["names"], "parts": r["parts"],
                       "cut": [{"a": i, "b": j} for i, j in r["cut"]],
                       "balance": round(r["balance"], 2), "detail": r["detail"], "unusual": r["unusual"]})
    routes.sort(key=lambda r: (-r["score"], -len(r["names"]), r["names"][0]))
    # Dasselbe Vorstufenpaar an zwei Schnittstellen ist für den Leser eine Dopplung: nur das beste behalten.
    best, once = set(), []
    for r in routes:
        key = tuple(p["smiles"] for p in r["parts"])
        if key not in best:
            best.add(key)
            once.append(r)
    routes = once
    limit = query.get("limit", 12)
    return {"routes": routes[:limit], "more": max(0, len(routes) - limit),
            "scanned": scanned, "partial": partial, "ms": int((time.time() - t0) * 1000)}
