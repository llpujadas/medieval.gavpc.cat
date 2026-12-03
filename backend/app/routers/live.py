from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import require_staff
from ..models import Position, User, utcnow
from ..realtime import hub
from ..services import build_snapshot, iso, public_config

router = APIRouter(tags=["live"])


@router.get("/config")
async def config():
    return public_config()


@router.get("/health")
async def health(db: AsyncSession = Depends(get_db)):
    await db.execute(select(1))
    return {"status": "ok", "ws_clients": hub.count, "time": iso(utcnow())}


@router.get("/live/snapshot")
async def snapshot(_: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    return await build_snapshot(db)


@router.get("/live/trail/{user_id}")
async def trail(
    user_id: int,
    minutes: int = Query(30, ge=1, le=24 * 60),
    _: User = Depends(require_staff),
    db: AsyncSession = Depends(get_db),
):
    since = utcnow() - timedelta(minutes=minutes)
    rows = (
        await db.execute(
            select(Position.lat, Position.lon, Position.recorded_at, Position.accuracy)
            .where(Position.user_id == user_id, Position.recorded_at >= since)
            .order_by(Position.recorded_at)
            .limit(5000)
        )
    ).all()
    return [
        {"lat": r.lat, "lon": r.lon, "at": iso(r.recorded_at), "accuracy": r.accuracy}
        for r in rows
        # descarta punts molt imprecisos per no dibuixar zig-zags
        if r.accuracy is None or r.accuracy <= 100
    ]
