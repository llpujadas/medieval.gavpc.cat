from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import get_current_user
from ..models import Unit, User, utcnow
from ..schemas import DutyIn, PositionIn
from ..services import InvalidPosition, live_user, publish_user, record_position, tracker_info, unit_dict

router = APIRouter(prefix="/me", tags=["me"])


@router.get("")
async def my_info(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    unit = await db.get(Unit, user.unit_id) if user.unit_id else None
    members = []
    if unit:
        rows = (await db.scalars(select(User).where(User.unit_id == unit.id, User.is_active.is_(True)).order_by(User.full_name))).all()
        members = [
            {"id": m.id, "full_name": m.full_name, "phone": m.phone, "is_unit_leader": m.is_unit_leader, "on_duty": m.on_duty}
            for m in rows
        ]
    return {
        "user": live_user(user),
        "unit": unit_dict(unit) if unit else None,
        "unit_members": members,
        "tracker": tracker_info(request, user),
    }


@router.post("/duty")
async def set_duty(data: DutyIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if user.on_duty != data.on_duty:
        user.on_duty = data.on_duty
        user.duty_changed_at = utcnow()
        await db.commit()
        publish_user(user)
    return live_user(user)


@router.post("/position", status_code=204)
async def post_position(data: PositionIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    ts = datetime.fromtimestamp(data.timestamp / 1000, tz=timezone.utc) if data.timestamp else None
    try:
        await record_position(
            db, user, lat=data.lat, lon=data.lon, source="web", accuracy=data.accuracy, speed=data.speed,
            heading=data.heading, altitude=data.altitude, battery=data.battery, recorded_at=ts,
        )
    except InvalidPosition as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e))
