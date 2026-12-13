# Messprotokoll Kalibrierung (Meilenstein M4)

Datum: 13.12.2026  
Messort: zuhause4  
Aufbau: Beacon (Holyiot nRF52810) auf gleicher Höhe wie der Sensor, freie Sicht, je Messpunkt mindestens 30 s.  
Jeder Wert ist der RSSI-Median, den der ESP32 alle 2 s über die letzten 6 s meldet.

| Sensor | Abstand | Meldungen | RSSI (Median) | Streuung | berechneter Abstand | Abweichung |
|---|---|---|---|---|---|---|
| A | 1 m | 19 | -78.0 dBm | -79 bis -77 dBm | 1.66 m | 0.66 m |
| A | 2 m | 20 | -77.0 dBm | -84 bis -77 dBm | 1.36 m | 0.64 m |
| A | 4 m | 18 | -77.0 dBm | -82 bis -75 dBm | 1.36 m | 2.64 m |
| A | 6 m | 17 | -89.0 dBm | -96 bis -83 dBm | 14.99 m | 8.99 m |
| A | 8 m | 20 | -85.0 dBm | -91 bis -83 dBm | 6.74 m | 1.26 m |
| A | 10 m | 22 | -88.0 dBm | -90 bis -86 dBm | 12.28 m | 2.28 m |

## Ergebnis

- **TxPower = -75.4 dBm** (RSSI in 1 m Abstand)
- **Umgebungsfaktor n = 1.15**
- Formel: d = 10 ^ ((TxPower − RSSI) / (10 · n)), umgesetzt in Backend/php/positioning.php (rssi_to_distance)
- **Ergebnis unplausibel, nicht übernommen** (erwartet: n zwischen 1,6 und 4, TxPower zwischen −90 und −40 dBm)
