"""Autentikasi guru: hash password, sesi berbasis cookie httpOnly, dan dependency FastAPI."""

import hashlib
import hmac
import re
import secrets
import time
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.auth import Teacher, TeacherSession

SESSION_COOKIE_NAME = "koreksi_session"
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
PBKDF2_ITERATIONS = 260_000
MIN_PASSWORD_LENGTH = 8
_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

DbSession = Annotated[Session, Depends(get_db)]


def normalize_username(username: str) -> str:
    return username.strip().lower()


def normalize_recovery_code(code: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", code.strip().upper())


def generate_recovery_code() -> str:
    """Membuat kode pemulihan 8 karakter mudah dibaca berformat KRS-XXXX-YYYY."""
    part1 = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(4))
    part2 = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(4))
    return f"KRS-{part1}-{part2}"


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${digest.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash:
        return False
    try:
        algorithm, iterations, salt, expected_hex = stored_hash.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt.encode("utf-8"), int(iterations)
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest.hex(), expected_hex)


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_session(db: Session, teacher: Teacher) -> str:
    """Membuat sesi baru dan mengembalikan token mentah untuk disimpan di cookie."""
    raw_token = secrets.token_urlsafe(32)
    db.add(
        TeacherSession(
            token_hash=_hash_token(raw_token),
            teacher_id=teacher.id,
            expires_at=int(time.time()) + SESSION_TTL_SECONDS,
        )
    )
    db.commit()
    return raw_token


def revoke_session(db: Session, raw_token: str | None) -> None:
    if not raw_token:
        return
    row = (
        db.query(TeacherSession)
        .filter(TeacherSession.token_hash == _hash_token(raw_token))
        .first()
    )
    if row is not None:
        db.delete(row)
        db.commit()


def _teacher_from_token(db: Session, raw_token: str | None) -> Teacher | None:
    if not raw_token:
        return None
    row = (
        db.query(TeacherSession)
        .filter(TeacherSession.token_hash == _hash_token(raw_token))
        .first()
    )
    if row is None:
        return None
    if row.expires_at <= int(time.time()):
        db.delete(row)
        db.commit()
        return None
    return db.get(Teacher, row.teacher_id)


def get_optional_teacher(request: Request, db: DbSession) -> Teacher | None:
    return _teacher_from_token(db, request.cookies.get(SESSION_COOKIE_NAME))


def require_teacher(request: Request, db: DbSession) -> Teacher:
    teacher = _teacher_from_token(db, request.cookies.get(SESSION_COOKIE_NAME))
    if teacher is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi login tidak ditemukan atau sudah berakhir. Silakan login kembali.",
        )
    return teacher


CurrentTeacher = Annotated[Teacher, Depends(require_teacher)]
OptionalTeacher = Annotated[Teacher | None, Depends(get_optional_teacher)]


def is_secure_request(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-proto", "")
    return request.url.scheme == "https" or forwarded.split(",")[0].strip() == "https"


def set_session_cookie(request: Request, response: Response, raw_token: str) -> None:
    secure = is_secure_request(request)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        # Di https cookie harus SameSite=None + Secure agar sesi tetap terkirim
        # walau frontend (Vercel) dan backend (domain API) berbeda domain.
        # Di lokal (http) tidak boleh None — browser menolaknya tanpa Secure.
        samesite="none" if secure else "lax",
        secure=secure,
        path="/",
    )


def clear_session_cookie(request: Request, response: Response) -> None:
    secure = is_secure_request(request)
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        samesite="none" if secure else "lax",
        secure=secure,
    )
