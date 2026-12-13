INSERT INTO devices
    (name, type, tag_id, x, y, last_seen)
VALUES
    ('EKG #01', 'EKG-Gerät', 'MT-01', 7.32, 5.28, now()),
    ('Pumpe #02', 'Infusionspumpe', 'MT-02', 9.36, 7.70, now()),
    ('Defi #03', 'Defibrillator', 'MT-03', 2.80, 8.60, now()),
    ('Beatmung #04', 'Beatmungsgerät', 'MT-04', 3.40, 3.10, now())
ON CONFLICT (tag_id) DO NOTHING;
