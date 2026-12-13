<?php
// Gemeinsame Hilfsfunktionen für alle API-Endpunkte
require_once __DIR__ . "/config.php";

// Unerwartete Fehler (z. B. SQL) immer als JSON beantworten, nie als HTML-Fehlerseite
set_exception_handler(function (Throwable $e) {
    error_log("MedTrack API: " . $e);
    fail("Interner Serverfehler.", 500);
});

function json_response(array $data, int $status = 200): never
{
    http_response_code($status);
    header("Content-Type: application/json; charset=utf-8");
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

// Fehlerantwort {"success": false, "message": ...} senden und abbrechen
function fail(string $message, int $status = 400): never
{
    json_response(["success" => false, "message" => $message], $status);
}

function require_method(string $method): void
{
    if ($_SERVER["REQUEST_METHOD"] !== $method) {
        header("Allow: $method");
        fail("Methode nicht erlaubt.", 405);
    }
}

function start_session(): void
{
    if (session_status() === PHP_SESSION_NONE) {
        session_set_cookie_params(["httponly" => true, "samesite" => "Strict"]);
        session_start();
    }
}

// 401, wenn niemand eingeloggt ist
function require_login(): array
{
    start_session();
    if (!isset($_SESSION["user_id"])) {
        fail("Nicht eingeloggt.", 401);
    }
    return ["id" => $_SESSION["user_id"], "username" => $_SESSION["username"], "role" => $_SESSION["role"]];
}

// 403, wenn der Benutzer kein Administrator ist
function require_admin(): array
{
    $user = require_login();
    if ($user["role"] !== "Administrator") {
        fail("Keine Berechtigung.", 403);
    }
    return $user;
}

// Positive Ganzzahl (z. B. eine ID) aus $_POST / $_GET, sonst null
function int_param(array $source, string $key): ?int
{
    $value = filter_var($source[$key] ?? null, FILTER_VALIDATE_INT, ["options" => ["min_range" => 1]]);
    return $value === false ? null : $value;
}

// PDO liefert Zahlen oft als Strings
function to_float($value): ?float
{
    return $value === null ? null : (float) $value;
}

function to_int($value): ?int
{
    return $value === null ? null : (int) $value;
}

// MAC-Adressen klein und mit ":" (so meldet sie der ESP32), Namen wie "MT-01" bleiben. Leer = kein Tag.
function normalize_tag(?string $tag): ?string
{
    $tag = trim((string) $tag);
    if ($tag === "") {
        return null;
    }
    if (preg_match('/^([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})$/i', $tag, $m)) {
        return strtolower(implode(":", array_slice($m, 1)));
    }
    return $tag;
}

// Gerätedaten aus einem Formular prüfen und bereinigt zurückgeben (sonst 400)
function device_input(array $source): array
{
    $name = trim((string) ($source["name"] ?? ""));
    $type = trim((string) ($source["type"] ?? ""));
    $tag = normalize_tag($source["tag_id"] ?? null);
    $status = trim((string) ($source["status"] ?? "Verfügbar"));
    $error = match (true) {
        $name === "" => "Bitte einen Gerätenamen angeben.",
        mb_strlen($name) > 100 => "Der Gerätename ist zu lang (max. 100 Zeichen).",
        $type === "" => "Bitte einen Gerätetyp angeben.",
        mb_strlen($type) > 100 => "Der Gerätetyp ist zu lang (max. 100 Zeichen).",
        $tag !== null && mb_strlen($tag) > 50 => "Der BLE-Tag ist zu lang (max. 50 Zeichen).",
        !in_array($status, ["Verfügbar", "Wartung"], true) => "Ungültiger Status.",
        default => null
    };
    if ($error !== null) {
        fail($error);
    }
    return ["name" => $name, "type" => $type, "tag_id" => $tag, "status" => $status];
}
