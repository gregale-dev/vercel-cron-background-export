CREATE TABLE IF NOT EXISTS cron_export (
    run_id uuid PRIMARY KEY,
    window_date date UNIQUE NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    csv_data bytea,
    checksum text,
    finished_at timestamptz
);
