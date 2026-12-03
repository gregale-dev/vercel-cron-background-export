import hmac
import os
from contextlib import asynccontextmanager
from datetime import date
from uuid import UUID, uuid4

from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel
from psycopg_pool import AsyncConnectionPool

KEY = os.environ.get("EXPORT_KEY", "").encode()


@asynccontextmanager
async def lifespan(app):
    url = os.environ.get("DATABASE_URL")
    app.state.pool = None
    if url:
        app.state.pool = AsyncConnectionPool(
            url, open=False, min_size=0, max_size=3, timeout=4,
            kwargs={"prepare_threshold": None, "connect_timeout": 5},
        )
        await app.state.pool.open()
    try:
        yield
    finally:
        if app.state.pool:
            await app.state.pool.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


class ExportRequest(BaseModel):
    window: date


def pool(provided):
    if len(KEY) < 32 or not hmac.compare_digest(provided.encode(), KEY):
        raise HTTPException(401, "Export authorization required")
    if app.state.pool is None:
        raise HTTPException(503, "Database not attached")
    return app.state.pool


@app.get("/healthz")
async def health():
    return {"ok": True}


@app.post("/exports", status_code=202)
async def enqueue(body: ExportRequest, x_export_key: str = Header(default="")):
    async with pool(x_export_key).connection() as conn:
        async with conn.transaction():
            row = await (await conn.execute(
                "INSERT INTO cron_export(run_id,window_date) VALUES (%s,%s) "
                "ON CONFLICT DO NOTHING RETURNING run_id,finished_at",
                (uuid4(), body.window),
            )).fetchone()
            duplicate = row is None
            if duplicate:
                row = await (await conn.execute(
                    "SELECT run_id,finished_at FROM cron_export WHERE window_date=%s",
                    (body.window,),
                )).fetchone()
    return {"run_id": row[0], "window": body.window, "duplicate": duplicate,
            "status": "succeeded" if row[1] else "accepted"}


async def fetch_job(run_id, key):
    async with pool(key).connection() as conn:
        row = await (await conn.execute(
            "SELECT window_date, csv_data, checksum FROM cron_export WHERE run_id=%s", (run_id,)
        )).fetchone()
    if row is None:
        raise HTTPException(404, "No such export")
    return row


@app.get("/exports/{run_id}")
async def status(run_id: UUID, x_export_key: str = Header(default="")):
    window, data, checksum = await fetch_job(run_id, x_export_key)
    return {"run_id": run_id, "window": window,
            "status": "succeeded" if data else "accepted", "sha256": checksum}


@app.get("/exports/{run_id}/report.csv")
async def artifact(run_id: UUID, x_export_key: str = Header(default="")):
    window, data, checksum = await fetch_job(run_id, x_export_key)
    if data is None:
        raise HTTPException(409, "Export not finished")
    return Response(
        data, media_type="text/csv", headers={"Cache-Control": "no-store", "ETag": f'"{checksum}"',
        "Content-Disposition": f'attachment; filename="report-{window.isoformat()}.csv"'},
    )
