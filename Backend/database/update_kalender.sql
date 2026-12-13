CREATE TABLE IF NOT EXISTS appointments (
    id SERIAL PRIMARY KEY,

    device_id INTEGER NOT NULL,

    type VARCHAR(30) NOT NULL DEFAULT 'Wartung',

    starts_at TIMESTAMPTZ NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'Geplant',

    note VARCHAR(500),

    created_by INTEGER,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT chk_appointment_type
        CHECK (type IN ('Wartung', 'Ausleihe', 'Sonstiges')),

    CONSTRAINT chk_appointment_status
        CHECK (status IN ('Geplant', 'Erledigt')),

    CONSTRAINT fk_appointment_device
        FOREIGN KEY (device_id)
        REFERENCES devices(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_appointment_user
        FOREIGN KEY (created_by)
        REFERENCES users(id)
        ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_appointments_start
ON appointments(starts_at);

CREATE INDEX IF NOT EXISTS idx_appointments_device
ON appointments(device_id);
