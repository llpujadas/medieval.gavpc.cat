import asyncio
import json

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect

from ..db import SessionLocal
from ..deps import STAFF_ROLES, user_from_token
from ..realtime import Client, hub
from ..services import build_snapshot, public_config

router = APIRouter()


@router.websocket("/ws")
async def live_ws(websocket: WebSocket, token: str = Query("")):
    await websocket.accept()
    async with SessionLocal() as db:
        try:
            user = await user_from_token(db, token)
        except HTTPException:
            await websocket.close(code=4401)
            return
    if user.role not in STAFF_ROLES:
        await websocket.close(code=4403)
        return

    client = Client(websocket, user.id)
    hub.add(client)

    async def sender() -> None:
        try:
            while True:
                await websocket.send_text(await client.queue.get())
        except Exception:
            pass

    async def send_snapshot() -> None:
        async with SessionLocal() as db:
            snap = await build_snapshot(db)
        client.queue.put_nowait(json.dumps({"type": "snapshot", "config": public_config(), **snap}, ensure_ascii=False))

    sender_task = asyncio.create_task(sender())
    try:
        await send_snapshot()
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                client.queue.put_nowait('{"type":"pong"}')
            elif msg == "resync":
                # Resincronització completa periòdica (xarxa de seguretat contra missatges perduts)
                await send_snapshot()
    except (WebSocketDisconnect, RuntimeError, asyncio.QueueFull):
        pass
    finally:
        hub.remove(client)
        sender_task.cancel()
