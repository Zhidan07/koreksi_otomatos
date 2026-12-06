from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.auth import router as auth_router
from app.api.routes.exams import router as exams_router
from app.api.routes.students import router as students_router
from app.api.routes.subjects import router as subjects_router
from app.core.config import settings
from app.core.database import Base, SessionLocal, engine, ensure_schema_columns
from app.models.auth import Teacher  # noqa: F401  # daftarkan tabel teachers/teacher_sessions
from app.services.students.seed_data import seed_roster_if_empty, seed_subjects_if_empty
from app.services.teacher_auth import require_teacher


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Menyiapkan tabel database, data awal siswa/mapel, dan direktori penyimpanan."""
    Base.metadata.create_all(bind=engine)
    ensure_schema_columns(engine)
    if settings.auto_seed_roster:
        with SessionLocal() as db:
            seed_roster_if_empty(db)
            seed_subjects_if_empty(db)
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    settings.overlays_dir.mkdir(parents=True, exist_ok=True)
    settings.templates_dir.mkdir(parents=True, exist_ok=True)
    settings.question_sheets_dir.mkdir(parents=True, exist_ok=True)
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(auth_router, prefix=settings.api_prefix)
    teacher_only = [Depends(require_teacher)]
    app.include_router(students_router, prefix=settings.api_prefix, dependencies=teacher_only)
    app.include_router(subjects_router, prefix=settings.api_prefix, dependencies=teacher_only)
    app.include_router(exams_router, prefix=settings.api_prefix, dependencies=teacher_only)

    @app.get("/health")
    def health_check() -> dict[str, str]:
        return {"status": "ok", "version": settings.app_version}

    return app


app = create_app()
