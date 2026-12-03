"""Process a single synthetic export, outside the HTTP request."""
import csv
import hashlib
import io
import os

import psycopg


def render(day):
    out = io.StringIO(newline="")
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["window_date", "report_item", "value"])
    writer.writerow([day.isoformat(), "visits", "3"])
    writer.writerow([day.isoformat(), "exports", "1"])
    return out.getvalue().encode()


if __name__ == "__main__":
    with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=5) as conn:
        conn.execute("SET LOCAL statement_timeout = '5s'")
        job = conn.execute(
            "SELECT run_id,window_date FROM cron_export WHERE finished_at IS NULL "
            "ORDER BY created_at,run_id LIMIT 1 FOR UPDATE SKIP LOCKED"
        ).fetchone()
        if job is None:
            print("No pending export.")
        else:
            data = render(job[1])
            digest = hashlib.sha256(data).hexdigest()
            conn.execute(
                "UPDATE cron_export SET csv_data=%s,checksum=%s,finished_at=now() WHERE run_id=%s",
                (data, digest, job[0]),
            )
            print(f"Export {job[0]} completed: sha256={digest}.")
