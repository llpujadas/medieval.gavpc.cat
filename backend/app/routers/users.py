from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import require_admin, require_staff
from ..models import Unit, User, utcnow
from ..realtime import hub
from ..schemas import DutyIn, UserCreate, UserUpdate
from ..security import hash_password, new_tracker_token
from ..services import admin_user, live_user, publish_user

router = APIRouter(prefix="/users", tags=["users"])


async def _get_user(db: AsyncSession, user_id: int) -> User:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Usuari no trobat")
    return user


async def _check_unit(db: AsyncSession, unit_id: int | None) -> None:
    if unit_id is not None and await db.get(Unit, unit_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "La unitat indicada no existeix")


async def _check_username(db: AsyncSession, username: str, exclude_id: int | None = None) -> None:
    q = select(User.id).where(User.username == username)
    if exclude_id is not None:
        q = q.where(User.id != exclude_id)
    if await db.scalar(q) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Ja existeix un usuari amb aquest nom d'usuari")


@router.get("")
async def list_users(viewer: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    users = (await db.scalars(select(User).order_by(User.full_name))).all()
    if viewer.role == "admin":
        return [admin_user(u) for u in users]
    return [live_user(u) for u in users]


@router.post("", status_code=201)
async def create_user(data: UserCreate, _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    await _check_username(db, data.username)
    await _check_unit(db, data.unit_id)
    user = User(
        username=data.username,
        full_name=data.full_name.strip(),
        phone=(data.phone or "").strip() or None,
        role=data.role,
        password_hash=hash_password(data.password),
        unit_id=data.unit_id,
        is_unit_leader=data.is_unit_leader,
        is_active=data.is_active,
        tracker_token=new_tracker_token(),
    )
    db.add(user)
    await db.commit()
    publish_user(user)
    return admin_user(user)


@router.patch("/{user_id}")
async def update_user(user_id: int, data: UserUpdate, admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    user = await _get_user(db, user_id)
    fields = data.model_dump(exclude_unset=True)

    if "username" in fields and fields["username"] is not None:
        await _check_username(db, fields["username"], exclude_id=user.id)
        user.username = fields["username"]
    if "unit_id" in fields:
        await _check_unit(db, fields["unit_id"])
        user.unit_id = fields["unit_id"]
        if fields["unit_id"] is None:
            user.is_unit_leader = False
    if fields.get("full_name") is not None:
        user.full_name = fields["full_name"].strip()
    if "phone" in fields:
        user.phone = (fields["phone"] or "").strip() or None
    if fields.get("role") is not None:
        if user.id == admin.id and fields["role"] != "admin":
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "No et pots treure el rol d'administrador a tu mateix")
        user.role = fields["role"]
    if fields.get("password"):
        user.password_hash = hash_password(fields["password"])
    if fields.get("is_unit_leader") is not None:
        user.is_unit_leader = fields["is_unit_leader"]
    if fields.get("is_active") is not None:
        if user.id == admin.id and not fields["is_active"]:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "No et pots desactivar a tu mateix")
        user.is_active = fields["is_active"]
        if not user.is_active:
            user.on_duty = False
    if fields.get("on_duty") is not None and fields["on_duty"] != user.on_duty:
        user.on_duty = fields["on_duty"]
        user.duty_hold = not fields["on_duty"]
        user.duty_changed_at = utcnow()

    await db.commit()
    if user.is_active:
        publish_user(user)
    else:
        hub.publish({"type": "user_deleted", "id": user.id})
    return admin_user(user)


@router.get("/{user_id}/tracker")
async def get_tracker(user_id: int, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    """Dades per configurar el mòbil (QR de Traccar/OwnTracks). Accessible per a operadors de sala."""
    user = await _get_user(db, user_id)
    return {"id": user.id, "username": user.username, "full_name": user.full_name, "tracker_token": user.tracker_token}


@router.post("/{user_id}/duty")
async def set_user_duty(user_id: int, data: DutyIn, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    """Treure o tornar al servei des de la sala.

    En treure'l, les posicions que encara enviï el seu mòbil s'ignoren fins que es reactivi
    (des de la sala o prement «Iniciar servei» a la web mòbil).
    """
    user = await _get_user(db, user_id)
    user.on_duty = data.on_duty
    user.duty_hold = not data.on_duty
    user.held_contact_at = None
    user.duty_changed_at = utcnow()
    await db.commit()
    publish_user(user)
    return live_user(user)


@router.post("/{user_id}/regenerate-tracker-token")
async def regenerate_token(user_id: int, _: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    user = await _get_user(db, user_id)
    user.tracker_token = new_tracker_token()
    await db.commit()
    return admin_user(user)


@router.delete("/{user_id}", status_code=204)
async def delete_user(user_id: int, admin: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    user = await _get_user(db, user_id)
    if user.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No et pots eliminar a tu mateix")
    await db.delete(user)
    await db.commit()
    hub.publish({"type": "user_deleted", "id": user_id})
