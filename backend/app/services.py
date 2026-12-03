from datetime import datetime, timedelta, timezone

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import settings
from .models import Position, Unit, User, utcnow
from .realtime import hub


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def live_user(u: User) -> dict:
    last = None
    if u.last_lat is not None and u.last_lon is not None:
        last = {
            "lat": u.last_lat,
            "lon": u.last_lon,
            "accuracy": u.last_accuracy,
            "speed": u.last_speed,
            "heading": u.last_heading,
            "altitude": u.last_altitude,
            "battery": u.last_battery,
            "source": u.last_source,
            "at": iso(u.last_seen_at),
        }
    return {
        "id": u.id,
        "username": u.username,
        "full_name": u.full_name,
        "phone": u.phone,
        "role": u.role,
        "is_active": u.is_active,
        "unit_id": u.unit_id,
        "is_unit_leader": u.is_unit_leader,
        "on_duty": u.on_duty,
        "duty_changed_at": iso(u.duty_changed_at),
        "last": last,
    }


def admin_user(u: User) -> dict:
    return live_user(u) | {"tracker_token": u.tracker_token, "created_at": iso(u.created_at)}


def unit_dict(u: Unit) -> dict:
    return {
        "id": u.id,
        "callsign": u.callsign,
        "name": u.name,
        "kind": u.kind,
        "color": u.color,
        "status": u.status,
        "status_changed_at": iso(u.status_changed_at),
        "notes": u.notes,
        "sort_order": u.sort_order,
        "is_active": u.is_active,
    }


def publish_user(u: User) -> None:
    hub.publish({"type": "user", "user": live_user(u)})


def publish_unit(u: Unit) -> None:
    hub.publish({"type": "unit", "unit": unit_dict(u)})


def public_config() -> dict:
    return {
        "app_name": settings.app_name,
        "map": {
            "lat": settings.map_default_lat,
            "lon": settings.map_default_lon,
            "zoom": settings.map_default_zoom,
        },
        "stale_after_seconds": settings.stale_after_seconds,
        "offline_after_seconds": settings.offline_after_seconds,
        "unit_separation_warning_m": settings.unit_separation_warning_m,
    }


async def build_snapshot(db: AsyncSession) -> dict:
    units = (await db.scalars(select(Unit).order_by(Unit.sort_order, Unit.callsign))).all()
    users = (await db.scalars(select(User).where(User.is_active.is_(True)).order_by(User.full_name))).all()
    return {
        "server_time": iso(utcnow()),
        "units": [unit_dict(u) for u in units],
        "users": [live_user(u) for u in users],
    }


def base_url(request: Request) -> str:
    if settings.public_base_url:
        return settings.public_base_url.rstrip("/")
    return str(request.base_url).rstrip("/")


def tracker_info(request: Request, user: User) -> dict:
    base = base_url(request)
    return {
        "token": user.tracker_token,
        "traccar_url": f"{base}/api/ingest/osmand",
        "owntracks_url": f"{base}/api/ingest/owntracks?token={user.tracker_token}",
    }


class InvalidPosition(ValueError):
    pass


async def record_position(
    db: AsyncSession,
    user: User,
    *,
    lat: float,
    lon: float,
    source: str,
    accuracy: float | None = None,
    speed: float | None = None,
    heading: float | None = None,
    altitude: float | None = None,
    battery: float | None = None,
    recorded_at: datetime | None = None,
) -> None:
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lat == 0 and lon == 0):
        raise InvalidPosition("Coordenades no vàlides")

    now = utcnow()
    ts = recorded_at or now
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    if ts > now + timedelta(seconds=30):  # rellotge del dispositiu avançat
        ts = now
    if speed is not None and speed < 0:
        speed = None
    if heading is not None and heading < 0:
        heading = None

    db.add(
        Position(
            user_id=user.id, lat=lat, lon=lon, accuracy=accuracy, speed=speed, heading=heading,
            altitude=altitude, battery=battery, source=source, recorded_at=ts, received_at=now,
        )
    )

    changed = False
    if user.last_seen_at is None or ts >= user.last_seen_at:
        user.last_lat, user.last_lon = lat, lon
        user.last_accuracy, user.last_speed, user.last_heading = accuracy, speed, heading
        user.last_altitude, user.last_source, user.last_seen_at = altitude, source, ts
        if battery is not None:
            user.last_battery = battery
        changed = True
    if not user.on_duty:
        # Si arriben posicions és que la persona està en servei
        user.on_duty = True
        user.duty_changed_at = now
        changed = True

    await db.commit()
    if changed:
        publish_user(user)
