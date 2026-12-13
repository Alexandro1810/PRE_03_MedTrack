<?php
// Termine für den Kalender, optional ?device_id=1
require_once __DIR__ . "/../database.php";
$user = require_login();

$deviceId = int_param($_GET, "device_id");
$stmt = db()->prepare(
    "SELECT a.id, a.device_id, d.name AS device_name, d.type AS device_type, a.type, a.status, a.note, a.created_by,
            u.username AS created_by_name, EXTRACT(EPOCH FROM a.starts_at)::BIGINT AS starts_at
     FROM appointments a
     JOIN devices d ON d.id = a.device_id
     LEFT JOIN users u ON u.id = a.created_by"
    . ($deviceId !== null ? " WHERE a.device_id = ?" : "")
    . " ORDER BY a.starts_at LIMIT 1000"
);
$stmt->execute($deviceId !== null ? [$deviceId] : []);

$isAdmin = $user["role"] === "Administrator";
$appointments = array_map(fn (array $a) => [
    "id" => (int) $a["id"],
    "device_id" => (int) $a["device_id"],
    "device_name" => $a["device_name"],
    "device_type" => $a["device_type"],
    "type" => $a["type"],
    "status" => $a["status"],
    "note" => $a["note"],
    "starts_at" => (int) $a["starts_at"],
    "created_by" => $a["created_by_name"],
    // ändern dürfen Administratoren und wer den Termin angelegt hat
    "can_edit" => $isAdmin || (int) $a["created_by"] === (int) $user["id"]
], $stmt->fetchAll());

json_response(["success" => true, "appointments" => $appointments]);
