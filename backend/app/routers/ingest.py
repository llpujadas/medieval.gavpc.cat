"""Recepció de posicions des d'apps externes que funcionen en segon pla.

* Traccar Client (Android / iOS) – protocol OsmAnd:
    URL del servidor:  https://<domini>/api/ingest/osmand
    Identificador del dispositiu: el "token de seguiment" de l'usuari
  Accepta tant el format clàssic (paràmetres a la URL / formulari) com el
  format JSON de les versions noves de Traccar Client.

* OwnTracks (mode HTTP):
    URL: https://<domini>/api/ingest/owntracks?token=<token>
  (o bé autenticació bàsica amb usuari qualsevol i el token com a contrasenya)
"""

import base64
import binascii
import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..models import User
from ..services import InvalidPosition, record_heartbeat, record_position

router = APIRouter(prefix="/ingest", tags=["ingest"])
log = logging.getLogger("ingest")

KNOTS_TO_MS = 0.514444


def _float(v: Any) -> float | None:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _parse_ts(v: Any) -> datetime | None:
    if v is None or v == "":
        return None
    num = _float(v)
    if num is not None:
        if num > 1e12:  # mil·lisegons
            num /= 1000
        try:
            return datetime.fromtimestamp(num, tz=timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    try:
        dt = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


async def _user_by_token(db: AsyncSession, token: str | None) -> User:
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Falta el token")
    user = await db.scalar(select(User).where(User.tracker_token == token.strip()))
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token desconegut")
    return user


def _battery_pct(v: Any) -> float | None:
    b = _float(v)
    if b is None or b < 0:
        return None
    return round(b * 100, 1) if b <= 1 else min(b, 100.0)


@router.api_route("/osmand", methods=["GET", "POST"])
async def osmand(request: Request, db: AsyncSession = Depends(get_db)):
    params: dict[str, Any] = dict(request.query_params)
    body_json: dict | None = None

    if request.method == "POST":
        ctype = request.headers.get("content-type", "")
        if "application/json" in ctype:
            try:
                body_json = await request.json()
            except ValueError:
                body_json = None
        elif "form" in ctype:
            form = await request.form()
            params.update({k: v for k, v in form.items() if isinstance(v, str)})

    if isinstance(body_json, dict) and "location" in body_json:
        # Format JSON de Traccar Client 9+
        locations = body_json["location"]
        if isinstance(locations, dict):
            locations = [locations]
        token = body_json.get("device_id") or params.get("id")
        user = await _user_by_token(db, token)
        for loc in locations or []:
            coords = loc.get("coords") or {}
            battery = (loc.get("battery") or {}).get("level")
            try:
                await record_position(
                    db, user, source="traccar",
                    lat=float(coords["latitude"]), lon=float(coords["longitude"]),
                    accuracy=_float(coords.get("accuracy")), speed=_float(coords.get("speed")),
                    heading=_float(coords.get("heading")), altitude=_float(coords.get("altitude")),
                    battery=_battery_pct(battery), recorded_at=_parse_ts(loc.get("timestamp")),
                )
            except (KeyError, TypeError, ValueError, InvalidPosition) as e:
                log.warning("Posició Traccar descartada (%s): %s", user.username, e)
        return Response(status_code=200)

    if isinstance(body_json, dict):
        # JSON pla (lat/lon al primer nivell)
        params.update({k: v for k, v in body_json.items() if not isinstance(v, (dict, list))})

    # Format clàssic OsmAnd (paràmetres)
    user = await _user_by_token(db, params.get("id") or params.get("deviceid") or params.get("device_id"))
    lat = _float(params.get("lat") if params.get("lat") is not None else params.get("latitude"))
    lon = _float(params.get("lon") if params.get("lon") is not None else params.get("longitude"))
    if lat is None or lon is None:
        # Batec de Traccar Client (sense GPS). Cal respondre 200: si no, l'app reintenta
        # indefinidament aquest element i bloqueja tota la cua de posicions posteriors.
        await record_heartbeat(db, user, at=_parse_ts(params.get("timestamp")), battery=_battery_pct(params.get("batt")), source="traccar")
        return Response(status_code=200)
    speed_knots = _float(params.get("speed"))
    try:
        await record_position(
            db, user, source="traccar", lat=lat, lon=lon,
            accuracy=_float(params.get("accuracy")),
            speed=speed_knots * KNOTS_TO_MS if speed_knots is not None else None,
            heading=_float(params.get("bearing") or params.get("heading")),
            altitude=_float(params.get("altitude")),
            battery=_battery_pct(params.get("batt")),
            recorded_at=_parse_ts(params.get("timestamp")),
        )
    except InvalidPosition as e:
        # Mai retornar error per dades dolentes: bloquejaria la cua del mòbil
        log.warning("Posició Traccar descartada (%s): %s", user.username, e)
    return Response(status_code=200)


def _basic_auth_password(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("basic "):
        return None
    try:
        decoded = base64.b64decode(header[6:]).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError):
        return None
    return decoded.split(":", 1)[1] if ":" in decoded else None


@router.post("/owntracks")
async def owntracks(request: Request, db: AsyncSession = Depends(get_db)):
    token = request.query_params.get("token") or _basic_auth_password(request)
    user = await _user_by_token(db, token)
    try:
        payload = await request.json()
    except ValueError:
        log.warning("OwnTracks: JSON no vàlid (%s)", user.username)
        return []

    if isinstance(payload, dict) and payload.get("_type") == "location":
        lat, lon = _float(payload.get("lat")), _float(payload.get("lon"))
        if lat is not None and lon is not None:
            vel = _float(payload.get("vel"))  # km/h
            try:
                await record_position(
                    db, user, source="owntracks", lat=lat, lon=lon,
                    accuracy=_float(payload.get("acc")),
                    speed=vel / 3.6 if vel is not None else None,
                    heading=_float(payload.get("cog")),
                    altitude=_float(payload.get("alt")),
                    battery=_battery_pct(payload.get("batt")),
                    recorded_at=_parse_ts(payload.get("tst")),
                )
            except InvalidPosition as e:
                log.warning("Posició OwnTracks descartada (%s): %s", user.username, e)
    # OwnTracks espera una llista JSON com a resposta
    return []
