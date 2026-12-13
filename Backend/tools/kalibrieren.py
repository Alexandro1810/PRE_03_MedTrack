"""Kalibrierung der Ortung (Meilenstein M4): Referenzmessungen in bekannten Abständen -> TX_POWER und ENV_FACTOR (n).

Voraussetzung: Backend läuft (docker compose up -d), der Sensor sendet, der Beacon liegt am Messpunkt.

  py Backend/tools/kalibrieren.py serie           geführt: fragt 1, 2, 4, 6, 8, 10 m der Reihe nach ab und wertet aus
  py Backend/tools/kalibrieren.py messen 1        Beacon in 1 m Abstand zu Sensor A messen (30 s)
  py Backend/tools/kalibrieren.py messen 2        ... ebenso für 2, 4, 6, 8 und 10 m
  py Backend/tools/kalibrieren.py auswerten       Werte berechnen und Messprotokoll schreiben
  py Backend/tools/kalibrieren.py auswerten --eintragen   zusätzlich in Backend/php/config.php eintragen
  py Backend/tools/kalibrieren.py neu             alle gespeicherten Messungen löschen

Optionen für "messen": anderer Sensor als 3. Argument (z. B. "messen 4 B"), --dauer 60 für längere Messung.
"""
import json
import math
import re
import statistics
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(__file__).with_name("kalibrierung.json")
CONFIG = ROOT / "Backend/php/config.php"
PROTOKOLL = ROOT / "Dokumentation/PRE_10_Messprotokoll/Messprotokoll_Kalibrierung.md"
GERAET_ID = 1   # Testgerät mit dem Beacon (EKG #01)


def sql(query):
    result = subprocess.run(["docker", "exec", "medtrack_db", "psql", "-U", "medtrack", "-d", "medtrack", "-At", "-c", query],
                            capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        sys.exit("Datenbank nicht erreichbar – läuft Docker (docker compose up -d)?\n" + result.stderr)
    return [line.split("|") for line in result.stdout.strip().splitlines() if line]


def laden():
    return json.loads(DATA.read_text(encoding="utf-8")) if DATA.exists() else []


def messen(abstand, sensor, dauer):
    if not sql(f"SELECT 1 FROM sensors WHERE id = '{sensor}' AND last_seen > now() - interval '10 seconds'"):
        sys.exit(f"Sensor {sensor} sendet gerade nicht – Strom, WLAN und Server-IP prüfen (Website: Sensoren online?).")
    print(f"Messe Sensor {sensor} bei {abstand} m für {dauer} s – Beacon nicht bewegen ...")
    time.sleep(8)   # das 6-s-Fenster der ESP32 leeren, damit keine Werte vom vorigen Messpunkt mitzählen
    werte, letzte, ende = [], None, time.time() + dauer
    while time.time() < ende:
        # nur frische Werte (höchstens 3 s alt), jede Meldung des Sensors (alle 2 s) nur einmal zählen
        for rssi, zeit in sql(f"SELECT rssi, measured_at FROM tag_readings WHERE device_id = {GERAET_ID} "
                              f"AND sensor_id = '{sensor}' AND measured_at > now() - interval '3 seconds'"):
            if zeit != letzte:
                letzte = zeit
                werte.append(float(rssi))
        time.sleep(1)
    if not werte:
        sys.exit(f"Keine Meldungen von Sensor {sensor} – ist er online und liegt der Beacon in Reichweite?")
    messungen = [m for m in laden() if not (m["sensor"] == sensor and m["abstand"] == abstand)]
    messungen.append({"sensor": sensor, "abstand": abstand, "rssi": werte, "zeit": datetime.now().isoformat(timespec="seconds")})
    DATA.write_text(json.dumps(sorted(messungen, key=lambda m: (m["sensor"], m["abstand"])), indent=1), encoding="utf-8")
    print(f"{len(werte)} Meldungen, Median {statistics.median(werte):.1f} dBm (Streuung {min(werte):.0f} bis {max(werte):.0f} dBm)")
    if len(werte) < dauer / 4:
        print("Achtung: wenige Meldungen – der Sensor empfängt den Beacon schlecht (Hindernis, Person dazwischen?).")


def auswerten(eintragen, ort=""):
    messungen = laden()
    if len({m["abstand"] for m in messungen}) < 2:
        sys.exit("Mindestens zwei verschiedene Abstände messen (z. B. 1 m und 4 m).")
    # Log-Distance-Modell: RSSI = TX_POWER - 10 * n * log10(d) -> Gerade über log10(d), Steigung = -10 * n
    xs = [math.log10(m["abstand"]) for m in messungen]
    ys = [statistics.median(m["rssi"]) for m in messungen]
    mx, my = statistics.mean(xs), statistics.mean(ys)
    steigung = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)
    tx_power, n = my - steigung * mx, -steigung / 10
    # typische Werte: n zwischen 1,6 (Gang) und 4 (viele Hindernisse), TxPower in 1 m je nach Sendeleistung ca. -40 bis -90 dBm
    plausibel = 1.6 <= n <= 4.0 and -90.0 <= tx_power <= -40.0
    zeilen = []
    for m, rssi in zip(messungen, ys):
        modell = 10 ** ((tx_power - rssi) / (10 * n))
        zeilen.append(f"| {m['sensor']} | {m['abstand']:g} m | {len(m['rssi'])} | {rssi:.1f} dBm | {min(m['rssi']):.0f} bis {max(m['rssi']):.0f} dBm "
                      f"| {modell:.2f} m | {abs(modell - m['abstand']):.2f} m |")
    text = "\n".join([
        "# Messprotokoll Kalibrierung (Meilenstein M4)", "",
        f"Datum: {datetime.now():%d.%m.%Y}  ",
        *([f"Messort: {ort}  "] if ort else []),
        "Aufbau: Beacon (Holyiot nRF52810) auf gleicher Höhe wie der Sensor, freie Sicht, je Messpunkt mindestens 30 s.  ",
        "Jeder Wert ist der RSSI-Median, den der ESP32 alle 2 s über die letzten 6 s meldet.", "",
        "| Sensor | Abstand | Meldungen | RSSI (Median) | Streuung | berechneter Abstand | Abweichung |",
        "|---|---|---|---|---|---|---|", *zeilen, "",
        "## Ergebnis", "",
        f"- **TxPower = {tx_power:.1f} dBm** (RSSI in 1 m Abstand)",
        f"- **Umgebungsfaktor n = {n:.2f}**",
        "- Formel: d = 10 ^ ((TxPower − RSSI) / (10 · n)), umgesetzt in Backend/php/positioning.php (rssi_to_distance)",
        "- Werte eingetragen in Backend/php/config.php (TX_POWER, ENV_FACTOR)" if eintragen and plausibel
        else "- Werte noch nicht eingetragen (auswerten --eintragen)" if plausibel
        else "- **Ergebnis unplausibel, nicht übernommen** (erwartet: n zwischen 1,6 und 4, TxPower zwischen −90 und −40 dBm)", ""])
    PROTOKOLL.parent.mkdir(parents=True, exist_ok=True)
    PROTOKOLL.write_text(text, encoding="utf-8")
    print(text)
    print(f"Messprotokoll gespeichert: {PROTOKOLL.relative_to(ROOT)}")
    if eintragen and not plausibel:
        print("Ergebnis unplausibel – Werte NICHT eingetragen. Tipps: Beacon-Intervall 160 (App Holyiot-beacon), "
              "--dauer 60, niemand dazwischen, ESP nicht direkt neben dem Laptop.")
    elif eintragen:
        cfg = CONFIG.read_text(encoding="utf-8")
        cfg = re.sub(r"const TX_POWER = [-\d.]+;", f"const TX_POWER = {tx_power:.1f};", cfg)
        cfg = re.sub(r"const ENV_FACTOR = [-\d.]+;", f"const ENV_FACTOR = {n:.2f};", cfg)
        CONFIG.write_text(cfg, encoding="utf-8")
        print("Werte in Backend/php/config.php eingetragen – wirken sofort, kein Neustart nötig.")


def serie(sensor, dauer):
    print(f"Geführte Kalibrierung mit Sensor {sensor}: Beacon jeweils auf gleicher Höhe wie den Sensor legen,")
    print("niemand steht dazwischen. s + Enter überspringt einen Abstand (zu wenig Platz), Strg+C bricht ab.\n")
    ort = input("Wo wird gemessen (z. B. Klassenraum)? ").strip()
    andere = [m for m in laden() if m["sensor"] != sensor]   # eine neue Serie ersetzt die alten Messungen dieses Sensors
    DATA.write_text(json.dumps(andere, indent=1), encoding="utf-8")
    for abstand in (1, 2, 4, 6, 8, 10):
        while True:
            if input(f"Beacon auf {abstand} m vor Sensor {sensor} legen, dann Enter: ").strip().lower() == "s":
                break
            try:
                messen(abstand, sensor, dauer)
                break
            except SystemExit as fehler:   # Sensor sendet nicht o. Ä. -> Hinweis zeigen und nochmal versuchen
                print(f"{fehler}\nNochmal mit Enter, überspringen mit s.")
    auswerten(eintragen=True, ort=ort)


if __name__ == "__main__":
    args = sys.argv[1:]
    dauer = 30
    if "--dauer" in args:
        i = args.index("--dauer")
        dauer = int(args[i + 1])
        del args[i:i + 2]
    eintragen = "--eintragen" in args
    args = [a for a in args if a != "--eintragen"]
    if not args or args[0] not in ("serie", "messen", "auswerten", "neu") or (args[0] == "messen" and len(args) < 2):
        sys.exit(__doc__)
    if args[0] in ("serie", "messen"):
        sensor = (args[1] if args[0] == "serie" and len(args) > 1 else args[2] if len(args) > 2 else "A").upper()
        if sensor not in ("A", "B", "C"):
            sys.exit("Sensor muss A, B oder C sein.")
    if args[0] == "serie":
        serie(sensor, dauer)
    elif args[0] == "messen":
        messen(float(args[1].replace(",", ".")), sensor, dauer)
    elif args[0] == "auswerten":
        auswerten(eintragen)
    else:
        DATA.unlink(missing_ok=True)
        print("Alle Messungen gelöscht.")
