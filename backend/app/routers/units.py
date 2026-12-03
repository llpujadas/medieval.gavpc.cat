from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import STAFF_ROLES, get_current_user, require_staff
from ..models import Unit, User, utcnow
from ..realtime import hub
from ..schemas import UnitCreate, UnitMembersIn, UnitStatusIn, UnitUpdate
from ..services import publish_unit, publish_user, unit_dict

router = APIRouter(prefix="/units", tags=["units"])


async def _get_unit(db: AsyncSession, unit_id: int) -> Unit:
    unit = await db.get(Unit, unit_id)
    if unit is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unitat no trobada")
    return unit


async def _check_callsign(db: AsyncSession, callsign: str, exclude_id: int | None = None) -> None:
    q = select(Unit.id).where(Unit.callsign == callsign)
    if exclude_id is not None:
        q = q.where(Unit.id != exclude_id)
    if await db.scalar(q) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Ja existeix una unitat amb l'indicatiu {callsign}")


@router.get("")
async def list_units(_: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    units = (await db.scalars(select(Unit).order_by(Unit.sort_order, Unit.callsign))).all()
    return [unit_dict(u) for u in units]


@router.post("", status_code=201)
async def create_unit(data: UnitCreate, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    callsign = data.callsign.strip().upper()
    await _check_callsign(db, callsign)
    unit = Unit(**data.model_dump(exclude={"callsign"}), callsign=callsign, status_changed_at=utcnow())
    db.add(unit)
    await db.commit()
    publish_unit(unit)
    return unit_dict(unit)


@router.patch("/{unit_id}")
async def update_unit(unit_id: int, data: UnitUpdate, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    unit = await _get_unit(db, unit_id)
    fields = data.model_dump(exclude_unset=True)
    if fields.get("callsign"):
        fields["callsign"] = fields["callsign"].strip().upper()
        await _check_callsign(db, fields["callsign"], exclude_id=unit.id)
    if fields.get("status") and fields["status"] != unit.status:
        unit.status_changed_at = utcnow()
    for key, value in fields.items():
        if key in ("callsign", "kind", "color", "status", "sort_order", "is_active") and value is None:
            continue
        setattr(unit, key, value)
    await db.commit()
    publish_unit(unit)
    return unit_dict(unit)


@router.post("/{unit_id}/status")
async def set_unit_status(unit_id: int, data: UnitStatusIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    """Canvi d'estat: personal de sala o membres de la pròpia unitat."""
    unit = await _get_unit(db, unit_id)
    if user.role not in STAFF_ROLES and user.unit_id != unit.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Només pots canviar l'estat de la teva unitat")
    if unit.status != data.status:
        unit.status = data.status
        unit.status_changed_at = utcnow()
        await db.commit()
        publish_unit(unit)
    return unit_dict(unit)


@router.put("/{unit_id}/members")
async def set_members(unit_id: int, data: UnitMembersIn, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    unit = await _get_unit(db, unit_id)
    wanted = set(data.user_ids)
    if data.leader_id is not None and data.leader_id not in wanted:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "El cap d'unitat ha de ser membre de la unitat")

    current = (await db.scalars(select(User).where(User.unit_id == unit.id))).all()
    new_members = (await db.scalars(select(User).where(User.id.in_(wanted)))).all() if wanted else []
    if len(new_members) != len(wanted):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Algun usuari indicat no existeix")

    touched: dict[int, User] = {}
    for u in current:
        if u.id not in wanted:
            u.unit_id = None
            u.is_unit_leader = False
            touched[u.id] = u
    for u in new_members:
        leader = u.id == data.leader_id
        if u.unit_id != unit.id or u.is_unit_leader != leader:
            u.unit_id = unit.id
            u.is_unit_leader = leader
            touched[u.id] = u
    await db.commit()
    for u in touched.values():
        publish_user(u)
    return {"unit_id": unit.id, "user_ids": sorted(wanted), "leader_id": data.leader_id}


@router.delete("/{unit_id}", status_code=204)
async def delete_unit(unit_id: int, _: User = Depends(require_staff), db: AsyncSession = Depends(get_db)):
    unit = await _get_unit(db, unit_id)
    members = (await db.scalars(select(User).where(User.unit_id == unit.id))).all()
    await db.execute(update(User).where(User.unit_id == unit.id).values(unit_id=None, is_unit_leader=False))
    await db.delete(unit)
    await db.commit()
    for u in members:
        await db.refresh(u)
        publish_user(u)
    hub.publish({"type": "unit_deleted", "id": unit_id})
