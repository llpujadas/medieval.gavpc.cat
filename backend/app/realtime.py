"""Difusió en temps real cap a les pantalles de sala (WebSocket).

Cada client té una cua pròpia i una tasca d'enviament, així les difusions
no bloquegen mai les peticions HTTP que les generen.

Nota: l'estat és en memòria del procés. Executa el backend amb UN sol worker
(és més que suficient per a centenars d'efectius).
"""

import asyncio
import json
import logging

from fastapi import WebSocket

log = logging.getLogger("realtime")


class Client:
    def __init__(self, ws: WebSocket, user_id: int):
        self.ws = ws
        self.user_id = user_id
        self.queue: asyncio.Queue[str] = asyncio.Queue(maxsize=2000)


class Hub:
    def __init__(self) -> None:
        self.clients: set[Client] = set()

    def add(self, client: Client) -> None:
        self.clients.add(client)

    def remove(self, client: Client) -> None:
        self.clients.discard(client)

    def publish(self, message: dict) -> None:
        data = json.dumps(message, ensure_ascii=False)
        for client in list(self.clients):
            try:
                client.queue.put_nowait(data)
            except asyncio.QueueFull:
                log.warning("Client WS saturat, es desconnecta (usuari %s)", client.user_id)
                self.clients.discard(client)
                asyncio.create_task(_safe_close(client.ws))

    @property
    def count(self) -> int:
        return len(self.clients)


async def _safe_close(ws: WebSocket) -> None:
    try:
        await ws.close(code=4000)
    except Exception:
        pass


hub = Hub()
