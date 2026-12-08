import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .maintenance import ensure_first_admin, maintenance_loop
from .routers import auth, ingest, layers, live, me, units, users, ws

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    await ensure_first_admin()
    task = asyncio.create_task(maintenance_loop())
    yield
    task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await task


is_dev = settings.environment != "production"
app = FastAPI(
    title=settings.app_name,
    lifespan=lifespan,
    docs_url="/api/docs" if is_dev else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if is_dev else None,
)

if settings.cors_origin_list:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

api = APIRouter(prefix="/api")
for r in (auth.router, users.router, units.router, layers.router, live.router, me.router, ingest.router, ws.router):
    api.include_router(r)
app.include_router(api)
