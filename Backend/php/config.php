<?php
// MedTrack-Konfiguration. Koordinaten in Metern, Ursprung (0 | 0) = linke untere Raumecke.
const STATION_NAME = "Station 2";
const ROOM_NAME = "Raum 01";
// Klassenraum ca. 9 × 7 m: A und B in den Ecken an der 9-m-Wand, C in der Mitte der Wand gegenüber
// (A = 0 | 0, B = 9 | 0, C = 4,5 | 7). Die Sensorpositionen stehen in der Datenbank (Tabelle sensors).
const ROOM_WIDTH = 9.0;
const ROOM_HEIGHT = 7.0;

// RSSI -> Entfernung (Log-Distance-Modell, siehe Pflichtenheft): d = 10 ^ ((TX_POWER - RSSI) / (10 * ENV_FACTOR))
// TX_POWER in 1 m gemessen (Messprotokolle 10-01/10-02), ENV_FACTOR im Klassenraum an Kontrollpunkten abstimmen
const TX_POWER = -77.0;    // TxPower: gemessener RSSI in genau 1 m Abstand (dBm)
const ENV_FACTOR = 2.5;    // Umgebungsfaktor n: 2 = freie Sicht, 2,5–3,5 = Innenraum mit Möbeln und Personen

const READING_MAX_AGE = 10;        // s – so alt dürfen Sensorwerte höchstens sein
const ONLINE_TIMEOUT = 30;         // s – ohne neue Messung gilt Gerät/Sensor als "kein Signal"
const POSITION_SMOOTHING = 0.5;    // Glättung: 0 = keine, 0.8 = sehr träge

// API-Key, mit dem sich die ESP32-Sensoren ausweisen (Backend/.env)
define("SENSOR_API_KEY", getenv("MEDTRACK_API_KEY") ?: "");
