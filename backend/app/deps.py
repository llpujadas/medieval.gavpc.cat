import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from .db import get_db
from .models import User
from .security import decode_access_token

bearer = HTTPBearer(auto_error=False)

STAFF_ROLES = ("admin", "operator")


async def user_from_token(db: AsyncSession, token: str) -> User:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Sessió no vàlida o caducada")
    try:
        payload = decode_access_token(token)
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise unauthorized
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise unauthorized
    return user


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Cal iniciar sessió")
    return await user_from_token(db, creds.credentials)


def require_roles(*roles: str):
    async def dependency(user: User = Depends(get_current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "No tens permisos per a aquesta acció")
        return user

    return dependency


require_staff = require_roles(*STAFF_ROLES)
require_admin = require_roles("admin")
