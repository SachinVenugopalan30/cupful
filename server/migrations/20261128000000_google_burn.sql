-- Total calories burned a day (resting + active, kcal) from Google Health. Derived data like
-- workouts: re-syncable, so not in backups, and kept when Google is disconnected.
CREATE TABLE google_burn (
    user_id   INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    date      TEXT    NOT NULL,
    kcal      REAL    NOT NULL,
    synced_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, date)
) STRICT;
