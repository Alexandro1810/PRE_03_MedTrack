"""Funktionstest der MedTrack-API (für M5/M7): py Backend/tools/api_test.py

Prüft Anmeldung, Geräte, Termine, Benutzer und Berechtigungen gegen das laufende Backend (localhost:8080).
Legt nur eigene Testdaten an und löscht sie am Ende wieder.
"""
import http.cookiejar
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE = "http://localhost:8080/api"
SEED = (Path(__file__).resolve().parents[1] / "database/seed.sql").read_text(encoding="utf-8")
ADMIN_PW = re.search(r"crypt\('([^']+)'", SEED).group(1)   # Standardpasswort aus seed.sql
OK, FAIL = [], []


def client():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def call(c, path, data=None):
    req = urllib.request.Request(f"{BASE}/{path}", data=urllib.parse.urlencode(data).encode() if data is not None else None)
    try:
        with c.open(req, timeout=5) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def check(name, cond, info=""):
    (OK if cond else FAIL).append(name)
    print(("OK   " if cond else "FEHL ") + name + (f"  ({info})" if info else ""))


admin = client()
check("Login Admin", call(admin, "auth/login.php", {"username": "admin", "password": ADMIN_PW})[0] == 200)
check("Falsches Passwort wird abgelehnt (401)", call(client(), "auth/login.php", {"username": "admin", "password": "falsch"})[0] == 401)
check("Ohne Login kein Zugriff (401)", call(client(), "devices/get.php")[0] == 401)

# Geräte
s, r = call(admin, "devices/create.php", {"name": "API-Test Gerät", "type": "Ultraschallgerät", "tag_id": "AA-BB-CC-DD-EE-01", "status": "Verfügbar"})
check("Gerät anlegen", s == 200, r.get("message"))
dev_id = r.get("id")
d = next(x for x in call(admin, "devices/get.php")[1]["devices"] if x["id"] == dev_id)
check("MAC wird vereinheitlicht", d["tag_id"] == "aa:bb:cc:dd:ee:01", d["tag_id"])
check("Doppelter Tag wird abgelehnt (409)", call(admin, "devices/create.php", {"name": "Doppelt", "type": "X", "tag_id": "aa:bb:cc:dd:ee:01"})[0] == 409)
check("Leerer Name wird abgelehnt (400)", call(admin, "devices/create.php", {"name": "", "type": "X"})[0] == 400)
check("Ausleihen", call(admin, "devices/borrow.php", {"device_id": dev_id})[0] == 200)
check("Doppelt ausleihen wird abgelehnt (409)", call(admin, "devices/borrow.php", {"device_id": dev_id})[0] == 409)
check("Zurückgeben", call(admin, "devices/return.php", {"device_id": dev_id})[0] == 200)
hist = call(admin, f"devices/history.php?device_id={dev_id}")[1]["history"]
check("Historie mit Ausleihe und Rückgabe", [h["action"] for h in hist] == ["Zurückgegeben", "Ausgeliehen"])
s, r = call(admin, "devices/update.php", {"device_id": dev_id, "name": "API-Test Gerät 2", "type": "Ultraschallgerät", "tag_id": "", "status": "Wartung"})
check("Gerät bearbeiten", s == 200, r.get("message"))
d = next(x for x in call(admin, "devices/get.php")[1]["devices"] if x["id"] == dev_id)
check("Status Wartung + Tag entfernt", d["status"] == "Wartung" and d["tag_id"] is None, f"{d['status']}, {d['tag_id']}")
s, r = call(admin, "devices/positions.php?device_id=1&minutes=10")
check("Standortverlauf abrufbar", s == 200 and isinstance(r.get("positions"), list), f"{len(r.get('positions', []))} Punkte")
check("Sensoren und Raum abrufbar", "room" in call(admin, "sensors/get.php")[1])

# Termine
s, r = call(admin, "appointments/create.php", {"device_id": dev_id, "type": "Wartung", "starts_at": "2026-12-01T07:00:00.000Z", "note": "Jahresprüfung"})
check("Wartung eintragen", s == 200, r.get("message"))
check("Ungültige Art wird abgelehnt (400)", call(admin, "appointments/create.php", {"device_id": dev_id, "type": "Urlaub", "starts_at": "2026-12-01T07:00:00.000Z"})[0] == 400)
apps = [a for a in call(admin, "appointments/get.php")[1]["appointments"] if a["device_id"] == dev_id]
check("Termin in der Liste", len(apps) == 1 and apps[0]["note"] == "Jahresprüfung" and apps[0]["can_edit"])
d = next(x for x in call(admin, "devices/get.php")[1]["devices"] if x["id"] == dev_id)
check("Nächste Wartung beim Gerät", d["next_maintenance"] == apps[0]["starts_at"])
check("Wartung erledigt", call(admin, "appointments/update.php", {"appointment_id": apps[0]["id"], "status": "Erledigt"})[0] == 200)
d = next(x for x in call(admin, "devices/get.php")[1]["devices"] if x["id"] == dev_id)
check("Letzte Wartung gesetzt, keine nächste", d["last_maintenance"] == apps[0]["starts_at"] and d["next_maintenance"] is None)

# Benutzer und Rechte
check("Benutzer anlegen", call(admin, "users/create.php", {"username": "apitest", "password": "testtest1", "role": "User"})[0] == 200)
uid = next(u["id"] for u in call(admin, "users/get.php")[1]["users"] if u["username"] == "apitest")
user = client()
check("Login als Benutzer", call(user, "auth/login.php", {"username": "apitest", "password": "testtest1"})[0] == 200)
check("Benutzer darf kein Gerät anlegen (403)", call(user, "devices/create.php", {"name": "X", "type": "Y"})[0] == 403)
check("Benutzer sieht keine Benutzerliste (403)", call(user, "users/get.php")[0] == 403)
check("Benutzer darf Admin-Termin nicht löschen (403)", call(user, "appointments/delete.php", {"appointment_id": apps[0]["id"]})[0] == 403)
check("Benutzer trägt Ausleihe ein", call(user, "appointments/create.php", {"device_id": dev_id, "type": "Ausleihe", "starts_at": "2026-12-03T09:30:00.000Z"})[0] == 200)
own = next(a for a in call(user, "appointments/get.php")[1]["appointments"] if a["type"] == "Ausleihe" and a["device_id"] == dev_id)
check("Benutzer löscht eigenen Termin", call(user, "appointments/delete.php", {"appointment_id": own["id"]})[0] == 200)
check("Falsches aktuelles Passwort (400)", call(user, "users/password.php", {"current_password": "falsch123", "new_password": "neuespw12"})[0] == 400)
check("Eigenes Passwort ändern", call(user, "users/password.php", {"current_password": "testtest1", "new_password": "neuespw12"})[0] == 200)
check("Admin setzt Passwort zurück", call(admin, "users/password.php", {"user_id": uid, "new_password": "zurueck12"})[0] == 200)
check("Admin kann sich nicht selbst löschen (409)", call(admin, "users/delete.php", {"user_id": 1})[0] == 409)

# Aufräumen
check("Testbenutzer löschen", call(admin, "users/delete.php", {"user_id": uid})[0] == 200)
check("Testgerät löschen (inkl. Termine)", call(admin, "devices/delete.php", {"device_id": dev_id})[0] == 200)
check("Keine Termine übrig", not [a for a in call(admin, "appointments/get.php")[1]["appointments"] if a["device_id"] == dev_id])

print(f"\nERGEBNIS: {len(OK)} OK, {len(FAIL)} fehlgeschlagen" + (f": {FAIL}" if FAIL else ""))
