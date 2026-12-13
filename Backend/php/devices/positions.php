<?php
// Standortverlauf: GET ?device_id=1&minutes=10 -> berechnete Positionen der letzten Minuten (älteste zuerst)
require_once __DIR__ . "/../database.php";
require_login();

$deviceId = int_param($_GET, "device_id") ?? fail("Keine gültige Geräte-ID angegeben.");
$minutes = min(int_param($_GET, "minutes") ?? 10, 240);
$stmt = db()->prepare(
    "SELECT x, y, EXTRACT(EPOCH FROM measured_at)::BIGINT AS t
     FROM sensor_data
     WHERE device_id = ? AND x IS NOT NULL AND y IS NOT NULL AND measured_at > now() - make_interval(mins => ?)
     ORDER BY measured_at
     LIMIT 1000"
);
$stmt->execute([$deviceId, $minutes]);

$positions = array_map(fn (array $p) => ["x" => (float) $p["x"], "y" => (float) $p["y"], "t" => (int) $p["t"]], $stmt->fetchAll());
json_response(["success" => true, "minutes" => $minutes, "positions" => $positions]);
