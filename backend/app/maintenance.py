import asyncio
import logging
from datetime import timedelta

from sqlalchemy import delete, func, select

from .config import settings
from .db import SessionLocal
from .models import Position, User, utcnow
from .security import hash_password, new_tracker_token
from .services import publish_user

log = logging.getLogger("maintenance")


async def ensure_first_admin() -> None:
    """Crea l'administrador inicial si la taula d'usuaris és buida."""
    if not settings.first_admin_username or not settings.first_admin_password:
        return
    async with SessionLocal() as db:
        if await db.scalar(select(func.count(User.id))):
            return
        db.add(
            User(
                username=settings.first_admin_username.strip().lower(),
                full_name=settings.first_admin_name,
                role="admin",
                password_hash=hash_password(settings.first_admin_password),
                tracker_token=new_tracker_token(),
            )
        )
        await db.commit()
        log.warning("Creat l'usuari administrador inicial '%s'", settings.first_admin_username)


async def run_maintenance_once() -> None:
    async with SessionLocal() as db:
        now = utcnow()
        # 1) Purga de l'historial de posicions
        if settings.position_retention_days > 0:
            cutoff = now - timedelta(days=settings.position_retention_days)
            res = await db.execute(delete(Position).where(Position.recorded_at < cutoff))
            if res.rowcount:
                log.info("Eliminades %s posicions antigues", res.rowcount)
        # 2) Fora de servei automàtic dels qui fa hores que no envien res
        if settings.auto_off_duty_after_minutes > 0:
            limit = now - timedelta(minutes=settings.auto_off_duty_after_minutes)
            stale = (
                await db.scalars(
                    select(User).where(
                        User.on_duty.is_(True),
                        func.coalesce(User.last_seen_at, User.duty_changed_at, User.created_at) < limit,
                    )
                )
            ).all()
            for u in stale:
                u.on_duty = False
                u.duty_changed_at = now
        else:
            stale = []
        await db.commit()
        for u in stale:
            publish_user(u)


async def maintenance_loop() -> None:
    while True:
        try:
            await run_maintenance_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Error en el manteniment periòdic")
        await asyncio.sleep(60)
