from typing import Literal

from pydantic import BaseModel, Field, field_validator

Role = Literal["admin", "operator", "volunteer"]
UnitKind = Literal["binomi", "grup", "vehicle", "moto", "bicicleta", "punt_fix", "sanitari", "altres"]
UnitStatus = Literal["disponible", "desplacant", "intervenint", "descans", "fora_servei"]

HEX_COLOR = r"^#[0-9a-fA-F]{6}$"


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=72)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(max_length=72)
    new_password: str = Field(min_length=1, max_length=72)


def _norm_username(v: str) -> str:
    v = v.strip().lower()
    if not v:
        raise ValueError("L'usuari no pot estar buit")
    return v


class UserCreate(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9._@-]+$")
    full_name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    role: Role = "volunteer"
    password: str = Field(min_length=1, max_length=72)
    unit_id: int | None = None
    is_unit_leader: bool = False
    is_active: bool = True

    _username = field_validator("username")(_norm_username)


class UserUpdate(BaseModel):
    username: str | None = Field(default=None, min_length=2, max_length=64, pattern=r"^[A-Za-z0-9._@-]+$")
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    role: Role | None = None
    password: str | None = Field(default=None, min_length=1, max_length=72)
    unit_id: int | None = None
    is_unit_leader: bool | None = None
    is_active: bool | None = None
    on_duty: bool | None = None

    @field_validator("username")
    @classmethod
    def _u(cls, v: str | None) -> str | None:
        return None if v is None else _norm_username(v)


class UnitCreate(BaseModel):
    callsign: str = Field(min_length=1, max_length=32)
    name: str | None = Field(default=None, max_length=120)
    kind: UnitKind = "binomi"
    color: str = Field(default="#2563eb", pattern=HEX_COLOR)
    status: UnitStatus = "disponible"
    notes: str | None = Field(default=None, max_length=2000)
    sort_order: int = 0
    is_active: bool = True


class UnitUpdate(BaseModel):
    callsign: str | None = Field(default=None, min_length=1, max_length=32)
    name: str | None = Field(default=None, max_length=120)
    kind: UnitKind | None = None
    color: str | None = Field(default=None, pattern=HEX_COLOR)
    status: UnitStatus | None = None
    notes: str | None = Field(default=None, max_length=2000)
    sort_order: int | None = None
    is_active: bool | None = None


class UnitStatusIn(BaseModel):
    status: UnitStatus


class UnitMembersIn(BaseModel):
    user_ids: list[int]
    leader_id: int | None = None


class DutyIn(BaseModel):
    on_duty: bool


class PositionIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    accuracy: float | None = Field(default=None, ge=0)
    speed: float | None = None
    heading: float | None = None
    altitude: float | None = None
    battery: float | None = Field(default=None, ge=0, le=100)
    timestamp: float | None = Field(default=None, description="Epoch en mil·lisegons")


class PositionBatchIn(BaseModel):
    positions: list[PositionIn] = Field(min_length=1, max_length=1000)


class LayerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str = Field(default="#f58220", pattern=HEX_COLOR)
    opacity: float = Field(default=0.25, ge=0, le=1)
    geojson: dict
    source_file: str | None = Field(default=None, max_length=255)
    sort_order: int = 0
    visible_by_default: bool = True


class LayerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    color: str | None = Field(default=None, pattern=HEX_COLOR)
    opacity: float | None = Field(default=None, ge=0, le=1)
    sort_order: int | None = None
    visible_by_default: bool | None = None
