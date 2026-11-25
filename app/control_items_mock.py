"""Positionen der Systemkontrolle fuer den Mock: Abgleich einer Benutzerliste mit den SOFA-Konten (Abschnitt 6.3).

Reine Funktionen ohne Zustand: synthetische Belegschaft, SOFA-Kontoliste je System, Beispiellisten mit
eingebauten Abweichungen, der Parser nach Abschnitt 10.1 (Wunsch: Spalten Nachname/Vorname) und der Abgleich.
Den Zustand (Bewertungen, Upload, Abschluss) haelt control_system_mock. Alle Daten sind synthetisch.
"""
from __future__ import annotations

import csv
import io
import random
import re
import unicodedata
import zipfile
from datetime import date, timedelta
from xml.etree import ElementTree

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 20000
MAX_FIELD = 255

_FIRST = ("Anna", "Ben", "Clara", "David", "Elif", "Finn", "Greta", "Hannes", "Ida", "Jonas", "Klara", "Luca",
          "Marie", "Nils", "Olga", "Paul", "Rosa", "Sven", "Tara", "Uwe", "Vera", "Yusuf", "Zoe", "Moritz",
          "Lea", "Timo", "Sina", "Malte", "Pia", "Erik", "Lina", "Jannik", "Selin", "Robin", "Frieda", "Aylin")
_LAST = ("Albrecht", "Bauer", "Conrad", "Dietz", "Ebert", "Franke", "Göbel", "Hartmann", "Iske", "Jäger",
         "Keller", "Lorenz", "Möller", "Neumann", "Ott", "Pohl", "Quast", "Richter", "Schulz", "Thiel", "Ulrich",
         "Voigt", "Wagner", "Zimmer", "Brandl", "Kraus", "Sommer", "Winter", "Haas", "Peters", "Böhm", "Roth")

# Welches Format die Kennung im System hat und wie viele Konten SOFA dort fuehrt.
SYSTEM_PROFILES = {
    101: {"style": "short", "size": 66, "reviewers": (9006, 9009), "full": True},
    102: {"style": "dotted", "size": 70, "reviewers": (9006, 9009), "full": True},
    103: {"style": "racf", "size": 56, "reviewers": (9010, 9011), "full": False},
    104: {"style": "racf", "size": 38, "reviewers": (9010, 9011), "full": False},
    105: {"style": "dotted", "size": 34, "reviewers": (9001, 9004), "full": False},
}
_RESOURCES = {
    101: ((5101, "Verzeichnisdienst · Admin-Gruppe", "VZD-ADM"), (5102, "Laufwerk Personal", "VZD-HR")),
    102: ((5201, "Mail & Office · Admin-Center", "MSO-ADM"), (5202, "Postfach Vertrieb", "MSO-MBX-VTR")),
    103: ((5301, "Telefonie · Supervisor", "TEL-SUP"),),
    104: ((5401, "Planung · Schichtplaner", "PLN-PLAN"),),
    105: ((5501, "Wissensdatenbank · Redaktion", "WIKI-RED"),),
}
_ROLES = ((1, "Mitarbeiter"), (7, "Agent"), (2, "Backoffice"), (11, "Team Nord"), (12, "Team Süd"), (30, "IT"))
# Backlogs der Aufgaben im Mock; die IT-Persona sieht nur "IT" (Schnellzugriff vs. Erinnerung per Mail).
BACKLOGS = {"IT": "IT-Support", "OFFICE": "Office-Team"}
_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})


def fold(value: str | None) -> str:
    """Vergleichsform: trim, casefold, Umlaute ausgeschrieben, Akzente entfernt."""
    text = str(value or "").strip().casefold().translate(_UMLAUTS)
    return "".join(ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch))


def norm_identifier(value: str | None) -> str:
    """Normalisierung der Kennung nach 10.1: trim + casefold, sonst keine Umformung."""
    return str(value or "").strip().casefold()


def staff(named: dict[int, str]) -> dict[int, dict]:
    """Synthetische Belegschaft: die benannten Pruefer des Mocks plus 110 weitere Personen (stabil)."""
    rng = random.Random("control-staff")
    people = {}
    for user_id, name in named.items():
        first, last = name.split(" ", 1)
        people[user_id] = {"id": user_id, "first_name": first, "last_name": last}
    seen = {(p["first_name"], p["last_name"]) for p in people.values()}
    user_id = 7001
    while len(people) < len(named) + 110:
        pair = (rng.choice(_FIRST), rng.choice(_LAST))
        if pair in seen:
            continue
        seen.add(pair)
        people[user_id] = {"id": user_id, "first_name": pair[0], "last_name": pair[1]}
        user_id += 1
    for person in people.values():
        person["name"] = f"{person['first_name']} {person['last_name']}"
        person["pnr"] = f"P{person['id'] % 10000:04d}"
        person["is_active"] = True
        person["exit_date"] = None
    return people


def identifier(person: dict, style: str, last_name: str | None = None) -> str:
    first, last = fold(person["first_name"]), fold(last_name or person["last_name"])
    if style == "dotted":
        return f"{first}.{last}"
    if style == "short":
        return f"{first[0]}{last}"[:8]
    return f"SD{person['id'] % 10000:04d}"


def _person_ref(person: dict) -> dict:
    return {key: person[key] for key in ("id", "name", "first_name", "last_name", "pnr", "is_active", "exit_date")}


def build_case(system_id: int, named: dict[int, str], anchor: date) -> dict:
    """SOFA-Seite eines Systems und die passende Beispielliste mit eingebauten Abweichungen.

    `anchor` ist der Erzeugungstag des Laufs; Fristen und Zeitpunkte liegen relativ dazu.
    """
    profile = SYSTEM_PROFILES[system_id]
    rng = random.Random(f"control-case-{system_id}")
    people = staff(named)
    style = profile["style"]
    pool = [pid for pid in people if pid not in named]  # die benannten Pruefer nur als Pruefer, nicht als Masse
    rng.shuffle(pool)
    reviewers = [pid for pid in profile["reviewers"] if pid in people]
    holders = reviewers + pool[:profile["size"] - len(reviewers)]
    spare = pool[profile["size"] - len(reviewers):]

    used = {"svc-scanner"}

    def unique(ident):
        """Kennungen sind eindeutig (10.1: keine geteilten Konten); Kollisionen bekommen eine Ziffer."""
        base, number = ident, 1
        while norm_identifier(ident) in used:
            number += 1
            ident = f"{base}{number}"
        used.add(norm_identifier(ident))
        return ident

    it_worker = {"id": 9009, "name": named.get(9009, "IT")}
    office_worker = {"id": 9007, "name": named.get(9007, "Office")}

    def task(task_id, label, status, backlog, day, assignee=None, done_by=None):
        """Aufgabe am Konto (Wunsch): Status, Backlog und Bearbeiter entscheiden ueber Link oder Erinnerung."""
        return {"id": task_id, "label": label, "status": status,
                "backlog": {"identifier": backlog, "name": BACKLOGS[backlog]}, "assignee": assignee,
                "due": day.isoformat() if status != "COMPLETED" else None,
                "completed_at": day.isoformat() if status == "COMPLETED" else None, "completed_by": done_by}

    def account(pid, status="ACTIVE", **extra):
        person = people[pid]
        since = anchor - timedelta(days=rng.randint(60, 900))
        role = _ROLES[pid % len(_ROLES)] if pid >= 7001 else (30, "IT")
        backlog = "IT" if rng.random() < 0.6 else "OFFICE"
        granted = task(40000 + pid % 10000, "Ressource vergeben", "COMPLETED", backlog, since,
                       done_by=it_worker if backlog == "IT" else office_worker)
        return {"identifier": unique(identifier(person, style)), "status": status, "archived": False,
                "person": _person_ref(person), "since": since.isoformat(), "revoked_at": None,
                "revocation_due": None, "task": None, "granted_by": granted,
                "via_roles": [{"id": role[0], "name": role[1]}], **extra}

    accounts = [account(pid) for pid in holders]
    by_pid = {acc["person"]["id"]: acc for acc in accounts}
    rows = []
    cursor = iter(holders[len(reviewers):])
    special = {}

    def take(kind):
        pid = next(cursor)
        special[kind] = pid
        return pid

    full = profile["full"]
    kinds = ["pair", "missing", "revoked_role", "pending_due", "requested", "hint_first", "hint_last"]
    if full:
        kinds += ["pending_future", "hint_double"]
    else:
        kinds = [kind for kind in kinds if rng.random() < 0.5] or ["missing"]
    for kind in kinds:
        take(kind)

    # Ausgetretene Person mit archivierter Kennung, die im System noch steht.
    ex = spare.pop()
    people[ex].update(is_active=False, exit_date=(anchor - timedelta(days=48)).isoformat())
    # Archivierte Kennung (9.0 B3): `revoked_at` ist die Archivierung, ohne Aufgabe und Vergabe.
    ex_account = account(ex, "REVOKED", archived=True, revoked_at=(anchor - timedelta(days=47)).isoformat(),
                         task=None, granted_by=None)
    ex_account["person"] = _person_ref(people[ex])
    accounts.append(ex_account)

    for pid, acc in by_pid.items():
        person = acc["person"]
        kind = next((k for k, v in special.items() if v == pid), None)
        if kind == "missing":
            continue
        if kind == "requested":
            acc.update(status="REQUESTED", since=(anchor + timedelta(days=1)).isoformat(), granted_by=None,
                       task=task(61000 + pid % 1000, "Ressource vergeben", "OPEN", "IT", anchor + timedelta(days=8)))
            continue
        last, first = person["last_name"], person["first_name"]
        ident = acc["identifier"]
        if kind == "pair":
            last = "Becker" if person["last_name"] != "Becker" else "Brandt"
            ident = unique(identifier(person, style, last))
        elif kind == "revoked_role":
            acc.update(status="REVOKED", revoked_at=(anchor - timedelta(days=20)).isoformat(),
                       task=task(60000 + pid % 1000, "Rollenentzug", "COMPLETED", "OFFICE", anchor - timedelta(days=20),
                                 done_by=office_worker))
        elif kind == "pending_due":
            acc.update(status="REVOCATION_REQUESTED", revocation_due=(anchor - timedelta(days=4)).isoformat(),
                       task=task(62000 + pid % 1000, "Ressource entziehen", "OPEN", "OFFICE", anchor - timedelta(days=4)))
        elif kind == "pending_future":
            acc.update(status="REVOCATION_REQUESTED", revocation_due=(anchor + timedelta(days=24)).isoformat(),
                       task=task(63000 + pid % 1000, "Ressource entziehen", "IN_PROGRESS", "OFFICE",
                                 anchor + timedelta(days=24), assignee=office_worker))
        elif kind == "hint_first":
            first = first[:3] if len(first) > 4 else f"{first}a"
        elif kind == "hint_last":
            last = f"{last}-{rng.choice(_LAST)}"
        elif kind == "hint_double":
            first, last = f"{first} {rng.choice(_FIRST)}", last
        rows.append({"identifier": ident, "last_name": last, "first_name": first})
    # Ausgetretene Person steht noch in der Liste, dazu ein Funktionskonto und eine Person ohne SOFA-Zugang.
    rows.append({"identifier": ex_account["identifier"], "last_name": people[ex]["last_name"],
                 "first_name": people[ex]["first_name"]})
    if full:
        rows.append({"identifier": "svc-scanner", "last_name": "Scanner", "first_name": ""})
        candidate = people[spare.pop()]
        rows.append({"identifier": unique(identifier(candidate, style)), "last_name": candidate["last_name"],
                     "first_name": candidate["first_name"]})
    rng.shuffle(rows)
    for line, row in enumerate(rows, start=2):
        row["line"] = line

    uncovered = []
    resources = _RESOURCES.get(system_id, ())
    if resources and reviewers and full:
        uncovered.append({"person": _person_ref(people[reviewers[0]]), "resource": _resource(resources[0]),
                          "reason": "no_role", "since": (anchor - timedelta(days=140)).isoformat(), "valid_until": None})
    if len(resources) > 1 or (resources and not full and rng.random() < 0.5):
        resource = resources[-1]
        uncovered.append({"person": _person_ref(people[ex]), "resource": _resource(resource),
                          "reason": "inactive_person", "since": (anchor - timedelta(days=400)).isoformat(),
                          "valid_until": None})
    if full:
        # Zuweisungen ohne Kennung (9.0 B3): ACTIVE -> MISSING_IN_SYSTEM, REQUESTED -> REQUESTED_IN_SOFA.
        for status in ("ACTIVE", "REQUESTED"):
            pid = spare.pop()
            acc = account(pid, status, identifier=None, _assignment_id=80000 + pid)
            if status == "REQUESTED":
                acc.update(since=(anchor + timedelta(days=2)).isoformat(), granted_by=None,
                           task=task(65000 + pid % 1000, "Ressource vergeben", "OPEN", "IT", anchor + timedelta(days=9)))
            accounts.append(acc)
    return {"accounts": accounts, "rows": rows, "uncovered": uncovered, "people": people}


def _resource(entry: tuple) -> dict:
    return {"id": entry[0], "name": entry[1], "technical_identifier": entry[2]}


# ---------- Abgleich (6.3) ----------

def name_match(row: dict, person: dict) -> str | None:
    """EQUAL, DIFFERENT oder None (Liste ohne Namen). Schreibweisen mit Umlauten gelten als gleich."""
    last, first = fold(row.get("last_name")), fold(row.get("first_name"))
    if last or first:
        same = last == fold(person["last_name"]) and first == fold(person["first_name"])
    elif row.get("name"):  # nur kombinierte Spalte "Name": Wortmengen vergleichen
        same = set(fold(row["name"]).split()) == set(fold(person["name"]).split())
    else:
        return None
    return "EQUAL" if same else "DIFFERENT"


def _list_block(row: dict) -> dict:
    """Listenseite nach 9.0 B3: fehlende Namen sind null, die Spalte `Name` steht zusaetzlich als `name`."""
    block = {"line": row["line"], "identifier": row["identifier"], "last_name": row.get("last_name") or None,
             "first_name": row.get("first_name") or None}
    if row.get("name"):
        block["name"] = row["name"]
    return block


def _sofa_side(acc: dict) -> dict:
    return {key: value for key, value in acc.items() if not key.startswith("_")}


def compare(rows: list[dict], case: dict, frozen_day: date) -> list[dict]:
    """Positionen nach 6.3 und 9.0 B3: je normalisierter Kennung ein ACCOUNT, dazu UNCOVERED (E8).

    `frozen_day` ist der Tag des Uploads (Einfrieren); danach richtet sich die Pflicht bei REVOCATION_PENDING.
    Interne Felder mit Unterstrich (`_subject`) gehen nicht in die API-Antwort.
    """
    index = {norm_identifier(acc["identifier"]): acc for acc in case["accounts"] if acc["identifier"]}
    with_account = {acc["person"]["id"] for acc in case["accounts"] if acc["status"] != "REVOKED"}
    by_name = {}
    for person in case["people"].values():
        by_name.setdefault(fold(person["name"]), []).append(person)
    seen, items = set(), []
    for row in rows:
        key = norm_identifier(row["identifier"])
        seen.add(key)
        acc = index.get(key)
        payload = {"list": _list_block(row), "sofa": _sofa_side(acc) if acc else None, "name_match": None,
                   "name_candidates": []}
        if acc is None:
            code, required = "NOT_IN_SOFA", True
            full = fold(" ".join(filter(None, (row.get("first_name"), row.get("last_name")))) or row.get("name"))
            payload["name_candidates"] = [
                {key2: p[key2] for key2 in ("id", "name", "pnr", "is_active")}
                for p in by_name.get(full, []) if p["id"] not in with_account
            ]
        else:
            payload["name_match"] = name_match(row, acc["person"])
            status = acc["status"]
            if status == "ACTIVE" or status == "REQUESTED":
                # REQUESTED und schon in der Liste: in 6.3 offen, im Mock unauffaellig (Backend-Request, Klaerung).
                code, required = None, False
            elif status == "REVOKED":
                code, required = "REVOKED_IN_SOFA", True
            else:
                code = "REVOCATION_PENDING"
                required = bool(acc["revocation_due"]) and date.fromisoformat(acc["revocation_due"]) < frozen_day
        items.append({"item_key": f"account:{key}", "item_kind": "ACCOUNT", "finding_code": code,
                      "decision_required": required, "payload": payload,
                      "_subject": acc["person"]["id"] if acc else None})
    for acc in case["accounts"]:
        key = norm_identifier(acc["identifier"])
        if key in seen or acc["status"] in ("REVOKED", "REVOCATION_REQUESTED"):
            continue
        code, required = ("MISSING_IN_SYSTEM", True) if acc["status"] == "ACTIVE" else ("REQUESTED_IN_SOFA", False)
        item_key = f"account:{key}" if acc["identifier"] else f"account-unset:{acc['_assignment_id']}"
        items.append({"item_key": item_key, "item_kind": "ACCOUNT", "finding_code": code,
                      "decision_required": required,
                      "payload": {"list": None, "sofa": _sofa_side(acc), "name_match": None, "name_candidates": []},
                      "_subject": acc["person"]["id"]})
    for entry in case["uncovered"]:
        items.append({"item_key": f"uncovered:{entry['person']['id']}:{entry['resource']['id']}",
                      "item_kind": "UNCOVERED", "finding_code": "UNCOVERED", "decision_required": True,
                      "payload": entry, "_subject": entry["person"]["id"]})
    return items


# ---------- Upload (10.1, Wunsch: Nachname/Vorname) ----------

_HEADERS = {"kennung": "identifier", "nachname": "last_name", "vorname": "first_name", "name": "name"}


def parse_upload(filename: str, content: bytes) -> tuple[list[dict], list[dict], list[dict]]:
    """Liefert (Zeilen, Fehler, Hinweise). Fehler tragen die Zeilennummer der Datei (Kopfzeile = 1)."""
    name = (filename or "").lower()
    if len(content) > MAX_BYTES:
        return [], [{"line": None, "message": "Datei größer als 5 MB"}], []
    if name.endswith(".csv"):
        table, error = _read_csv(content)
    elif name.endswith(".xlsx"):
        table, error = _read_xlsx(content)
    else:
        return [], [{"line": None, "message": "Nur CSV oder XLSX"}], []
    if error:
        return [], [{"line": None, "message": error}], []
    if not table:
        return [], [{"line": 1, "message": "Kopfzeile fehlt"}], []
    header = [re.sub(r"\s+", "", str(cell or "")).casefold() for cell in table[0]]
    columns = {_HEADERS[cell]: index for index, cell in enumerate(header) if cell in _HEADERS}
    if "identifier" not in columns:
        return [], [{"line": 1, "message": "Spalte „Kennung“ fehlt"}], []
    warnings = []
    ignored = [table[0][i] for i, cell in enumerate(header) if cell and cell not in _HEADERS]
    if ignored:
        warnings.append({"code": "columns_ignored", "message": f"Ignorierte Spalten: {', '.join(map(str, ignored))}"})
    if not {"last_name", "first_name", "name"} & set(columns):
        warnings.append({"code": "no_names", "message": "Ohne Namen: kein Namensabgleich"})

    rows, errors, first_line = [], [], {}
    for line, cells in enumerate(table[1:], start=2):
        values = {field: str(cells[i]).strip() if i < len(cells) and cells[i] is not None else ""
                  for field, i in columns.items()}
        if not any(values.values()):
            continue
        if len(rows) >= MAX_ROWS:
            errors.append({"line": line, "message": "Mehr als 20 000 Zeilen"})
            break
        ident = values["identifier"]
        key = norm_identifier(ident)
        if not key:
            errors.append({"line": line, "message": "Kennung leer"})
            continue
        if any(len(value) > MAX_FIELD for value in values.values()):
            errors.append({"line": line, "message": "Feld länger als 255 Zeichen"})
            continue
        if key in first_line:
            errors.append({"line": line, "message": f"Kennung doppelt: {ident} (auch Zeile {first_line[key]})"})
            continue
        first_line[key] = line
        row = {"line": line, "identifier": ident, "last_name": values.get("last_name") or None,
               "first_name": values.get("first_name") or None}
        if values.get("name"):
            row["name"] = values["name"]  # kombinierter Name: Vergleich ueber Wortmengen
        rows.append(row)
    if not rows and not errors:
        errors.append({"line": None, "message": "Die Datei ist leer."})
    return rows, errors, warnings


def _read_csv(content: bytes) -> tuple[list[list[str]], str | None]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return [], "Datei ist nicht UTF-8"
    first = text.split("\n", 1)[0]
    delimiter = ";" if first.count(";") >= first.count(",") else ","
    return list(csv.reader(io.StringIO(text), delimiter=delimiter)), None


_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _read_xlsx(content: bytes) -> tuple[list[list[str]], str | None]:
    """Erstes Arbeitsblatt, nur Werte (wie openpyxl mit data_only). Der Mock kommt ohne openpyxl aus."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
        names = archive.namelist()
        shared = []
        if "xl/sharedStrings.xml" in names:
            root = ElementTree.fromstring(archive.read("xl/sharedStrings.xml"))
            shared = ["".join(t.text or "" for t in si.iter(f"{{{_NS['m']}}}t")) for si in root.findall("m:si", _NS)]
        sheets = sorted(name for name in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name))
        if not sheets:
            return [], "Kein Arbeitsblatt"
        root = ElementTree.fromstring(archive.read(sheets[0]))
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError):
        return [], "XLSX nicht lesbar (verschlüsselt oder beschädigt?)"
    table = []
    for row in root.iter(f"{{{_NS['m']}}}row"):
        cells = {}
        for cell in row.findall("m:c", _NS):
            column = re.match(r"[A-Z]+", cell.get("r", "A"))[0]
            index = 0
            for char in column:
                index = index * 26 + ord(char) - 64
            kind, value = cell.get("t"), cell.find("m:v", _NS)
            if kind == "s" and value is not None:
                text = shared[int(value.text)]
            elif kind == "inlineStr":
                text = "".join(t.text or "" for t in cell.iter(f"{{{_NS['m']}}}t"))
            else:
                text = value.text if value is not None else ""
                text = text[:-2] if text and text.endswith(".0") else text  # Zahlen ohne ".0" (10.2)
            cells[index - 1] = text
        line = int(row.get("r", len(table) + 1))
        while len(table) < line - 1:
            table.append([])
        table.append([cells.get(i, "") for i in range(max(cells) + 1)] if cells else [])
    return table, None


def sample_csv(case: dict, variant: str) -> bytes:
    """Beispielliste fuer den Mock: `valid` aus dem Fall, `invalid` mit leerer und doppelter Kennung."""
    rows = [[row["identifier"], row["last_name"], row["first_name"]] for row in case["rows"]]
    if variant == "invalid":
        rows.insert(4, ["", "Ohne", "Kennung"])
        rows.insert(9, [rows[2][0].upper(), rows[2][1], rows[2][2]])
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";", lineterminator="\n")
    writer.writerow(["Kennung", "Nachname", "Vorname"])
    writer.writerows(rows)
    return buffer.getvalue().encode("utf-8")
