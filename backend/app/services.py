from datetime import datetime, timedelta, timezone

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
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
        "duty_hold": u.duty_hold,
        "held_contact_at": iso(u.held_contact_at),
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
        "app_subtitle": settings.app_subtitle,
        "app_logo": settings.app_logo,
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


async def _held_should_ignore(db: AsyncSession, user: User) -> bool:
    """Retirat des de la sala: decideix si s'ignoren les dades que arriben.

    - Si el mòbil continua enviant sense interrupció → s'ignoren (no es desen) i es marca el contacte.
    - Si hi ha hagut un silenci de DUTY_HOLD_RESUME_MINUTES o més (s'havia aturat l'app) → es reactiva.
    """
    if not user.duty_hold:
        return False
    now = utcnow()
    last = user.held_contact_at or user.duty_changed_at
    if last is None or now - last >= timedelta(minutes=settings.duty_hold_resume_minutes):
        user.duty_hold = False
        user.held_contact_at = None
        return False
    user.held_contact_at = now
    await db.commit()
    publish_user(user)
    return True


def _clean_point(p: dict, now: datetime) -> dict:
    lat, lon = p["lat"], p["lon"]
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lat == 0 and lon == 0):
        raise InvalidPosition("Coordenades no vàlides")
    ts = p.get("recorded_at") or now
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    if ts > now + timedelta(seconds=30):  # rellotge del dispositiu avançat
        ts = now
    speed, heading = p.get("speed"), p.get("heading")
    return {
        "lat": lat, "lon": lon, "accuracy": p.get("accuracy"),
        "speed": speed if speed is not None and speed >= 0 else None,
        "heading": heading if heading is not None and heading >= 0 else None,
        "altitude": p.get("altitude"), "battery": p.get("battery"), "recorded_at": ts,
    }


async def record_positions(db: AsyncSession, user: User, points: list[dict], *, source: str) -> int:
    """Desa una o més posicions (idempotent: les repetides s'ignoren) i notifica la sala.

    Les posicions endarrerides (p. ex. enviades després de recuperar cobertura) es desen
    a l'historial però no substitueixen una "última posició" més recent.
    Retorna el nombre de posicions vàlides.
    """
    if await _held_should_ignore(db, user):
        # Retirat del servei des de la sala: no es desa res (privacitat)
        return 0
    now = utcnow()
    clean: list[dict] = []
    for p in points:
        try:
            clean.append(_clean_point(p, now))
        except (InvalidPosition, KeyError, TypeError):
            continue
    if not clean:
        raise InvalidPosition("Cap posició vàlida")

    rows = [{**c, "user_id": user.id, "source": source, "received_at": now} for c in clean]
    stmt = pg_insert(Position).values(rows).on_conflict_do_nothing(index_elements=["user_id", "recorded_at"])
    await db.execute(stmt)

    newest = max(clean, key=lambda c: c["recorded_at"])
    changed = False
    if user.last_seen_at is None or newest["recorded_at"] >= user.last_seen_at:
        user.last_lat, user.last_lon = newest["lat"], newest["lon"]
        user.last_accuracy, user.last_speed = newest["accuracy"], newest["speed"]
        user.last_heading, user.last_altitude = newest["heading"], newest["altitude"]
        user.last_source, user.last_seen_at = source, newest["recorded_at"]
        if newest["battery"] is not None:
            user.last_battery = newest["battery"]
        changed = True
    if not user.on_duty:
        # Si arriben posicions és que la persona està en servei
        user.on_duty = True
        user.duty_changed_at = now
        changed = True

    await db.commit()
    if changed:
        publish_user(user)
    return len(clean)


async def record_position(db: AsyncSession, user: User, *, source: str, **point) -> None:
    await record_positions(db, user, [point], source=source)


async def record_heartbeat(db: AsyncSession, user: User, *, at: datetime | None = None, battery: float | None = None, source: str) -> None:
    """Batec sense coordenades (dispositiu viu però sense posició nova): manté la persona com a connectada."""
    if await _held_should_ignore(db, user):
        return
    now = utcnow()
    ts = at or now
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    ts = min(ts, now)
    changed = False
    if user.last_lat is not None and (user.last_seen_at is None or ts > user.last_seen_at):
        user.last_seen_at = ts
        user.last_source = source
        changed = True
    if battery is not None:
        user.last_battery = battery
        changed = True
    if not user.on_duty:
        user.on_duty = True
        user.duty_changed_at = now
        changed = True
    if changed:
        await db.commit()
        publish_user(user)
