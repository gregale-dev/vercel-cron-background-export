import os
from pathlib import Path

import psycopg

if __name__ == "__main__":
    with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"], connect_timeout=5) as conn:
        conn.execute(Path(__file__).with_name("schema.sql").read_text())
