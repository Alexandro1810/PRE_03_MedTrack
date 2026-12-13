<?php
// Termin anlegen: POST device_id, type (Wartung | Ausleihe | Sonstiges), starts_at (ISO-8601), note (optional)
require_once __DIR__ . "/../database.php";
require_method("POST");
$user = require_login();

$deviceId = int_param($_POST, "device_id");
$type = trim((string) ($_POST["type"] ?? ""));
$note = trim((string) ($_POST["note"] ?? ""));
try {
    $startsAt = new DateTimeImmutable((string) ($_POST["starts_at"] ?? ""));
} catch (Exception) {
    $startsAt = null;
}
$error = match (true) {
    $deviceId === null => "Bitte ein Gerät auswählen.",
    !in_array($type, ["Wartung", "Ausleihe", "Sonstiges"], true) => "Bitte eine gültige Art des Termins wählen.",
    $startsAt === null || ($_POST["starts_at"] ?? "") === "" => "Bitte Datum und Uhrzeit angeben.",
    mb_strlen($note) > 500 => "Die Bemerkung ist zu lang (max. 500 Zeichen).",
    default => null
};
if ($error !== null) {
    fail($error);
}

$db = db();
$stmt = $db->prepare("SELECT name FROM devices WHERE id = ?");
$stmt->execute([$deviceId]);
$deviceName = $stmt->fetchColumn();
if ($deviceName === false) {
    fail("Gerät nicht gefunden.", 404);
}

$db->prepare("INSERT INTO appointments (device_id, type, starts_at, note, created_by) VALUES (?, ?, ?, ?, ?)")
   ->execute([$deviceId, $type, $startsAt->format(DATE_ATOM), $note === "" ? null : $note, $user["id"]]);

json_response(["success" => true, "message" => "$type für $deviceName wurde eingetragen."]);
