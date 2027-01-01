# retro_suggest.py
# "Suggest precursors": Welche Bindung im gezeichneten Zielmolekül lässt sich mit einer benannten Reaktion knüpfen,
# und welche zwei Bausteine braucht man dazu? Dazu die Umwandlungen: aus welcher einen Vorstufe wird das Ziel in
# einem Schritt, ohne dass eine Bindung geknüpft wird (Keton -> Alkohol, Benzylether -> Alkohol)?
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
# Umwandlungen (ein Edukt, ein Produkt) laufen durch dieselbe Mühle, brauchen aber eigene Filter: rückwärts passt
# "häng irgendwo eine Boronsäure an" oder "mach aus der Bindung eine Doppelbindung" auf fast jedes Atom. Deshalb
# zusätzlich (siehe _transform):
#   a. das Reaktionszentrum muss im Ziel eine bekannte funktionelle Gruppe treffen - ein aromatisches C-H ist keine,
#   b. das Muster muss mindestens zwei Atome des Ziels festlegen (sonst ist es "irgendein Atom"),
#   c. die Vorstufe darf kein Motiv dazubekommen, das es als Flasche nicht gibt (Enol, gem-Diol, Halbaminal).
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
MIN_MATCH = 2        # Umwandlung: so viele Atome des Ziels muss das Muster mindestens festlegen

# Elemente, die in gewöhnlichen Laborreagenzien vorkommen. Alles andere (Sn, Hg, Zn, Mg, Li …) ist echte Chemie,
# aber als Vorschlag zweite Wahl - das kostet Punkte und wird in der Oberfläche benannt.
ORDINARY = {"B", "C", "N", "O", "F", "Si", "P", "S", "Cl", "Br", "I"}

# Eine Atomliste im Muster ([Cl,Br,I]) hat kein festes Element; RDKit erzeugt daraus ein Platzhalteratom.
# Darum wird sie vorher auf einen Vertreter festgelegt - Br als das übliche Halogen in Kupplungen, O vor S und N.
_PREFER = ["Br", "Cl", "I", "F", "O", "C", "N", "S", "c", "n", "P", "Li", "Na"]
_NUM = {"#5": "B", "#6": "C", "#7": "N", "#8": "O", "#9": "F", "#14": "Si", "#15": "P",
        "#16": "S", "#17": "Cl", "#35": "Br", "#53": "I"}
_LIST = re.compile(r"\[((?:[A-Za-z]{1,2}|#\d+)(?:,(?:[A-Za-z]{1,2}|#\d+))+)((?:;[^\]]*)?)\]")

# Motive, die es als Vorstufe im Regal nicht gibt. Rückwärts entstehen sie laufend: "Hydrierung" rückwärts macht
# aus jedem C-C eine Doppelbindung und damit aus einem Alkohol ein Enol. Geprüft wird nur, was die Vorstufe
# gegenüber dem Ziel dazubekommt - ein Ziel, das selbst ein Enol ist, bleibt erlaubt.
_UNSTABLE = [
    ("enol", "[C;!$(C=O)]=[C]-[OX2H1]"),
    ("gem-diol", "[CX4]([OX2H1])[OX2H1]"),
    ("halohydrin at one carbon", "[CX4]([OX2H1])[F,Cl,Br,I]"),
    ("hemiaminal", "[CX4]([OX2H1])[NX3]"),
    ("carbamic acid", "[NX3][CX3](=O)[OX2H1]"),
    ("strained alkene", "[C;r3,r4]=[C;r3,r4]"),
    ("allene", "[CX3]=[CX2]=[CX3]"),
]
_UNSTABLE = [(n, Chem.MolFromSmarts(s)) for n, s in _UNSTABLE]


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


def _unstable_count(mol):
    """Wie oft kommt jedes unbeständige Motiv im Molekül vor?"""
    return {n: len(mol.GetSubstructMatches(q)) for n, q in _UNSTABLE if q is not None}


def _gained(mol, base):
    """Motive, die diese Vorstufe gegenüber dem Ziel dazubekommen hat (leer = in Ordnung)."""
    now = _unstable_count(mol)
    return [n for n, k in now.items() if k > base.get(n, 0)]


def _claimed(mol):
    """Atome des Ziels, die das Muster ausdrücklich festlegt - das Reaktionszentrum, in Zielindizes."""
    out = set()
    for a in mol.GetAtoms():
        d = a.GetPropsAsDict()
        if "react_atom_idx" in d and a.HasProp("old_mapno"):
            out.add(int(d["react_atom_idx"]))
    return out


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


def _route(target, parts, groups, unstable):
    """Aus einem Rückschnitt eine Route machen, oder None, wenn einer der Filter greift."""
    mols = []
    for p in parts:
        m = _precursor(p)
        if m is None:
            return None
        if _gained(m, unstable):
            return None                                    # Enol, gem-Diol … : als Vorstufe gibt es das nicht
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


def _transform(target, parts, groups, fg, match, unstable):
    """Aus einem Rückschnitt ohne Schnitt eine Umwandlung machen (eine Vorstufe), oder None."""
    if len(parts) != 1:
        return None
    m = _precursor(parts[0])
    if m is None:
        return None
    if match < MIN_MATCH:
        return None                                        # das Muster legt zu wenig vom Ziel fest
    centre = _claimed(m)
    if not (centre & fg):
        return None                                        # das Zentrum sitzt nicht an einer funktionellen Gruppe
    if not any(m.HasSubstructMatch(q) for _, q in groups):
        return None                                        # die Vorstufe trägt keine bekannte funktionelle Gruppe
    if _gained(m, unstable):
        return None                                        # Enol, gem-Diol … : als Vorstufe gibt es das nicht
    kept = sum(1 for a in m.GetAtoms() if "react_atom_idx" in a.GetPropsAsDict())
    elements = {a.GetSymbol() for a in m.GetAtoms()}
    return {
        "cut": (),
        "centre": tuple(sorted(centre)),
        "parts": [{"smiles": Chem.MolToSmiles(m),
                   "atoms": sorted(int(a.GetPropsAsDict()["react_atom_idx"]) for a in m.GetAtoms()
                                   if "react_atom_idx" in a.GetPropsAsDict()),
                   "added": m.GetNumHeavyAtoms() - kept,
                   "heavy": m.GetNumHeavyAtoms()}],
        "balance": 1.0,
        "added": m.GetNumHeavyAtoms() - kept,
        "match": match,
        "unusual": sorted(elements - ORDINARY - {"H"}),
    }


def _score_fgi(route):
    """Plausibilität einer Umwandlung, höchstens 100. Andere Teile als beim Schnitt: es zerfällt nichts, dafür
    zählt, wie viel vom Ziel das Muster überhaupt erkennt.

    names   25  wie viele benannte Reaktionen dieselbe Umwandlung vorschlagen
    match   35  wie viele Atome des Ziels das Muster festlegt (ein Keton ist mehr als "irgendein C")
    detail  20  wie genau die Vorstufe im Muster steht
    usual   10  nur gewöhnliche Elemente
    simple  10  wie wenig das Muster an der Vorstufe dazuerfindet (eine Schutzgruppe kostet etwas)
    """
    names = min(len(route["names"]), 3) / 3.0
    match = min(route["match"], 6) / 6.0
    detail = min(route["detail"], 8) / 8.0
    usual = 0.0 if route["unusual"] else 1.0
    simple = max(0.0, 1.0 - min(route["added"], 8) / 8.0)
    return round(25 * names + 35 * match + 20 * detail + 10 * usual + 10 * simple)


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


def _dedupe(routes):
    """Dasselbe Vorstufenpaar an zwei Stellen ist für den Leser eine Dopplung: nur das beste behalten."""
    best, once = set(), []
    for r in routes:
        key = tuple(p["smiles"] for p in r["parts"])
        if key not in best:
            best.add(key)
            once.append(r)
    return once


def run(query):
    """query: {templates, groups, target:{id, smiles}, limit, transforms}
    Antwort: routes (Schnitte in zwei Bausteine) und transforms (Umwandlungen aus einer Vorstufe)."""
    t0 = time.time()
    target = Chem.MolFromSmiles(query.get("target", {}).get("smiles", ""))
    if target is None:
        return {"routes": [], "transforms": [], "error": "Could not read the selected structure."}
    if target.GetNumAtoms() > MAX_TARGET:
        return {"routes": [], "transforms": [],
                "error": f"The structure has more than {MAX_TARGET} atoms: pick a smaller target."}

    groups = []
    for g in query.get("groups", []):
        q = Chem.MolFromSmarts(g.get("pattern", ""))
        if q is not None:
            groups.append((g.get("name", ""), q))

    want_fgi = query.get("transforms", True)
    # Atome des Ziels, die zu einer bekannten funktionellen Gruppe gehören, und seine unbeständigen Motive
    fg = {i for _, q in groups for m in target.GetSubstructMatches(q) for i in m}
    unstable = _unstable_count(target)

    flat = Chem.MolToSmiles(target, isomericSmiles=False)
    found, fgis, scanned, partial, checked = {}, {}, 0, False, {}
    for t in query.get("templates", []):
        if time.time() - t0 > BUDGET:
            partial = True
            break
        if len(found) + len(fgis) >= MAX_ROUTES:
            partial = True
            break
        left, _, right = t.get("smirks", "").partition(">>")
        if "." in right:
            continue                                       # macht vorwärts mehrere Produkte: kein Vorschlag
        cut = "." in left
        if not cut and not want_fgi:
            continue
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
        match = rxn.GetReactantTemplate(0).GetNumAtoms()   # wie viel vom Ziel das Muster erkennt
        scanned += 1
        try:
            sets = rxn.RunReactants((target,), maxProducts=MAX_CUTS)
        except Exception:
            continue
        for s in sets:
            route = _route(target, s, groups, unstable) if cut else _transform(target, s, groups, fg, match, unstable)
            if route is None:
                continue
            smiles = tuple(p["smiles"] for p in route["parts"])
            if not cut and smiles[0] == Chem.MolToSmiles(target):
                continue                                   # dieselbe Verbindung: keine Umwandlung
            # Gegenprobe je Muster und Vorstufenpaar, damit sie nur einmal läuft. Jeder Name in der Liste
            # hat sie bestanden, nicht nur der erste.
            ck = (t["smirks"], smiles)
            if ck not in checked:
                checked[ck] = _verify(fwd, smiles, flat)
            if not checked[ck]:
                continue
            into = found if cut else fgis
            key = (route["cut"], smiles) if cut else smiles
            old = into.get(key)
            if old is None:
                route["names"] = [t["name"]]
                route["own"] = bool(t.get("own"))
                route["detail"] = detail
                into[key] = route
            else:
                if t["name"] not in old["names"]:
                    old["names"].append(t["name"])
                old["own"] = old["own"] or bool(t.get("own"))
                old["detail"] = max(old["detail"], detail)

    routes = []
    for r in found.values():
        r["names"].sort()
        routes.append({"score": _score(r), "names": r["names"], "parts": r["parts"], "own": r["own"],
                       "cut": [{"a": i, "b": j} for i, j in r["cut"]],
                       "balance": round(r["balance"], 2), "detail": r["detail"], "unusual": r["unusual"]})
    routes.sort(key=lambda r: (-r["score"], -len(r["names"]), r["names"][0]))
    routes = _dedupe(routes)

    trans = []
    for r in fgis.values():
        r["names"].sort()
        trans.append({"score": _score_fgi(r), "names": r["names"], "parts": r["parts"], "own": r["own"],
                      "cut": [], "centre": list(r["centre"]), "balance": 1.0, "sites": 1,
                      "detail": r["detail"], "match": r["match"], "unusual": r["unusual"]})
    trans.sort(key=lambda r: (-r["score"], -len(r["names"]), r["names"][0]))
    trans = _dedupe(trans)
    # Dieselbe Umwandlung an mehreren Stellen (ein Molekül mit sechs Alkoholen) wäre sechsmal dieselbe Zeile.
    # Nur die beste bleibt stehen, dazu die Zahl der Stellen - so bleiben verschiedene Reaktionen sichtbar.
    byname, ordered = {}, []
    for r in trans:
        key = tuple(r["names"])
        if key in byname:
            byname[key]["sites"] += 1
        else:
            byname[key] = r
            ordered.append(r)
    trans = ordered

    limit = query.get("limit", 12)
    tlimit = max(1, min(limit, query.get("transformLimit", 6)))
    return {"routes": routes[:limit], "more": max(0, len(routes) - limit),
            "transforms": trans[:tlimit], "moreTransforms": max(0, len(trans) - tlimit),
            "scanned": scanned, "partial": partial, "ms": int((time.time() - t0) * 1000)}
