import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.agents import router as agents_router
from app.api.chat import router as chat_router
from app.api.email import router as email_router
from app.api.health import router as health_router
from app.api.ingest import router as ingest_router
from app.api.mcp import router as mcp_router
from app.api.memory import router as memory_router
from app.api.reports import router as reports_router
from app.api.retrieve import router as retrieve_router
from app.core.config import settings
from app.services.embeddings import EmbeddingError, validate_embedding_config

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        validate_embedding_config()
    except EmbeddingError as exc:
        if settings.environment.lower() == "production":
            raise
        logger.warning("Embedding config check: %s", exc)
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    docs_url="/docs" if settings.debug else None,
    redoc_url="/redoc" if settings.debug else None,
    lifespan=lifespan,
)

app.include_router(health_router, prefix="/api/v1/health", tags=["health"])
app.include_router(ingest_router, prefix="/api/v1", tags=["ingest"])
app.include_router(retrieve_router, prefix="/api/v1", tags=["retrieval"])
app.include_router(chat_router, prefix="/api/v1", tags=["chat"])
app.include_router(agents_router, prefix="/api/v1", tags=["agents"])
app.include_router(email_router, prefix="/api/v1", tags=["email"])
app.include_router(reports_router, prefix="/api/v1", tags=["reports"])
app.include_router(memory_router, prefix="/api/v1", tags=["memories"])
app.include_router(mcp_router, prefix="/api/v1", tags=["mcp"])


@app.get("/")
def root() -> dict[str, str]:
    return {"message": "WorkMesh AI Service is running."}
