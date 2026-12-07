import os
from collections.abc import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


def normalize_database_url(raw_url: str) -> str:
    """Menyesuaikan skema postgres:// atau postgresql:// dari cloud ke driver psycopg v3."""
    url = raw_url.strip()
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


def _build_engine():
    raw_db_url = (
        os.getenv("DATABASE_URL")
        or os.getenv("POSTGRES_URL")
        or settings.database_url
    )
    db_url = normalize_database_url(raw_db_url)
    connect_args = {}
    if db_url.startswith("sqlite"):
        connect_args = {"check_same_thread": False}
    return create_engine(db_url, connect_args=connect_args, pool_pre_ping=True)


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Base class untuk semua model SQLAlchemy."""


def ensure_schema_columns(target_engine: Engine) -> None:
    """Menambahkan kolom baru secara aman pada database yang sudah ada (SQLite/PostgreSQL)."""
    inspector = inspect(target_engine)
    blob_type = "BYTEA" if target_engine.dialect.name == "postgresql" else "BLOB"
    migrations = {
        "teachers": {
            "recovery_code_hash": "VARCHAR(255)",
        },
        "exams": {
            "teacher_id": "INTEGER",
            "target_class": "VARCHAR(80)",
            "grading_mode": "VARCHAR(32) DEFAULT 'omr_hybrid'",
            "arabic_mode": "VARCHAR(32) DEFAULT 'standard'",
            "question_sheet_path": "VARCHAR(500)",
            "question_sheet_data": blob_type,
            "question_sheet_mime": "VARCHAR(80)",
            "question_sheet_notes": "VARCHAR(30000)",
        },
        "submissions": {
            "student_id": "INTEGER",
            "class_name": "VARCHAR(80)",
            "extracted_name": "VARCHAR(150)",
            "name_match_score": "FLOAT DEFAULT 1.0",
            "original_image_data": blob_type,
            "overlay_image_data": blob_type,
            "ai_analysis_json": "JSON",
        },
    }
    with target_engine.begin() as conn:
        for table_name, columns in migrations.items():
            if not inspector.has_table(table_name):
                continue
            existing = {col["name"] for col in inspector.get_columns(table_name)}
            for col_name, col_type in columns.items():
                if col_name not in existing:
                    conn.execute(
                        text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}")
                    )
        if target_engine.dialect.name == "postgresql" and inspector.has_table("grading_results"):
            for col in inspector.get_columns("grading_results"):
                if col["name"] == "notes" and getattr(col.get("type"), "length", None):
                    conn.execute(
                        text("ALTER TABLE grading_results ALTER COLUMN notes TYPE TEXT")
                    )
                    break


def get_db() -> Generator[Session, None, None]:
    """Dependency session database per-request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
