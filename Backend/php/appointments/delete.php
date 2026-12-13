<?php
require_once __DIR__ . "/../database.php";
require_method("POST");
$user = require_login();

$appointmentId = int_param($_POST, "appointment_id") ?? fail("Keine gültige Termin-ID angegeben.");
$db = db();
$stmt = $db->prepare("SELECT created_by FROM appointments WHERE id = ?");
$stmt->execute([$appointmentId]);
$createdBy = $stmt->fetchColumn();
if ($createdBy === false) {
    fail("Termin nicht gefunden.", 404);
}
if ($user["role"] !== "Administrator" && (int) $createdBy !== (int) $user["id"]) {
    fail("Nur Administratoren oder wer den Termin angelegt hat, dürfen ihn löschen.", 403);
}

$db->prepare("DELETE FROM appointments WHERE id = ?")->execute([$appointmentId]);

json_response(["success" => true, "message" => "Termin wurde gelöscht."]);
