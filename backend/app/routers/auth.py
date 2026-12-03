from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import get_current_user
from ..models import User
from ..schemas import ChangePasswordIn, LoginIn
from ..security import create_access_token, hash_password, login_throttle, verify_password
from ..services import live_user

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login")
async def login(data: LoginIn, request: Request, db: AsyncSession = Depends(get_db)):
    username = data.username.strip().lower()
    client_ip = request.client.host if request.client else "?"
    key = f"{username}|{client_ip}"
    if login_throttle.blocked(key):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Massa intents fallits. Torna-ho a provar d'aquí 15 minuts.")

    user = await db.scalar(select(User).where(User.username == username))
    if user is None or not verify_password(data.password, user.password_hash):
        login_throttle.fail(key)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Usuari o contrasenya incorrectes")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Aquest usuari està desactivat")

    login_throttle.reset(key)
    return {"access_token": create_access_token(user.id, user.role), "token_type": "bearer", "user": live_user(user)}


@router.post("/refresh")
async def refresh(user: User = Depends(get_current_user)):
    """Renova la sessió (el frontend ho fa periòdicament perquè no caduqui mai en servei)."""
    return {"access_token": create_access_token(user.id, user.role), "token_type": "bearer", "user": live_user(user)}


@router.get("/me")
async def me(user: User = Depends(get_current_user)):
    return live_user(user)


@router.post("/change-password", status_code=204)
async def change_password(data: ChangePasswordIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "La contrasenya actual no és correcta")
    user.password_hash = hash_password(data.new_password)
    await db.commit()
