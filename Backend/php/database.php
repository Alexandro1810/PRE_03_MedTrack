<?php
// PostgreSQL-Verbindung, Zugangsdaten aus Backend/.env (docker-compose)
require_once __DIR__ . "/helpers.php";

function db(): PDO
{
    static $db = null;
    if ($db !== null) {
        return $db;
    }
    $host = getenv("DB_HOST") ?: "db";
    $port = getenv("DB_PORT") ?: "5432";
    $name = getenv("POSTGRES_DB") ?: "medtrack";
    try {
        $db = new PDO(
            "pgsql:host=$host;port=$port;dbname=$name;options='--client_encoding=UTF8'",
            getenv("POSTGRES_USER") ?: "medtrack",
            getenv("POSTGRES_PASSWORD") ?: "medtrack",
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
        );
    } catch (PDOException $e) {
        error_log("MedTrack DB: " . $e->getMessage());
        fail("Datenbankverbindung fehlgeschlagen.", 500);
    }
    return $db;
}
