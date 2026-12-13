<?php
// Termin als erledigt / geplant markieren: POST appointment_id, status (Geplant | Erledigt)
require_once __DIR__ . "/../database.php";
require_method("POST");
$user = require_login();

$appointmentId = int_param($_POST, "appointment_id");
$status = trim((string) ($_POST["status"] ?? ""));
if ($appointmentId === null || !in_array($status, ["Geplant", "Erledigt"], true)) {
    fail("Ungültige Angaben.");
}

$db = db();
$stmt = $db->prepare(
    "SELECT a.type, a.created_by, d.name AS device_name FROM appointments a JOIN devices d ON d.id = a.device_id WHERE a.id = ?"
);
$stmt->execute([$appointmentId]);
$appointment = $stmt->fetch() ?: fail("Termin nicht gefunden.", 404);
if ($user["role"] !== "Administrator" && (int) $appointment["created_by"] !== (int) $user["id"]) {
    fail("Nur Administratoren oder wer den Termin angelegt hat, dürfen ihn ändern.", 403);
}

$db->prepare("UPDATE appointments SET status = ? WHERE id = ?")->execute([$status, $appointmentId]);

json_response([
    "success" => true,
    "message" => "{$appointment["type"]} für {$appointment["device_name"]}: " . ($status === "Erledigt" ? "erledigt." : "wieder geplant.")
]);
