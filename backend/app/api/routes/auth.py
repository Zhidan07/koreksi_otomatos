from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request, Response, status

from app.models.auth import Teacher
from app.schemas.auth import AuthStatus, TeacherLogin, TeacherOut, TeacherRegister
from app.services.teacher_auth import (
    CurrentTeacher,
    DbSession,
    OptionalTeacher,
    clear_session_cookie,
    create_session,
    hash_password,
    normalize_username,
    revoke_session,
    set_session_cookie,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _create_teacher(db: DbSession, payload: TeacherRegister) -> Teacher:
    username = normalize_username(payload.username)
    exists = db.query(Teacher).filter(Teacher.username == username).first()
    if exists is not None:
        raise HTTPException(
            status_code=400,
            detail=f"Username '{username}' sudah dipakai guru lain.",
        )
    teacher = Teacher(
        username=username,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
    )
    db.add(teacher)
    db.commit()
    db.refresh(teacher)
    return teacher


@router.get("/status", response_model=AuthStatus)
def auth_status(db: DbSession, teacher: OptionalTeacher) -> AuthStatus:
    return AuthStatus(
        has_teacher=db.query(Teacher).count() > 0,
        teacher=TeacherOut.model_validate(teacher) if teacher is not None else None,
    )


@router.post("/register", response_model=TeacherOut, status_code=status.HTTP_201_CREATED)
def register(
    payload: TeacherRegister,
    request: Request,
    response: Response,
    db: DbSession,
) -> Teacher:
    """Membuat akun guru pertama. Setelah ada akun, penambahan lewat /auth/teachers."""
    if db.query(Teacher).count() > 0:
        raise HTTPException(
            status_code=403,
            detail=(
                "Akun guru sudah tersedia. Silakan login, lalu tambahkan akun guru baru "
                "dari menu akun di kanan atas."
            ),
        )
    teacher = _create_teacher(db, payload)
    raw_token = create_session(db, teacher)
    teacher.last_login_at = datetime.now(timezone.utc)
    db.commit()
    set_session_cookie(request, response, raw_token)
    return teacher


@router.post("/login", response_model=TeacherOut)
def login(
    payload: TeacherLogin,
    request: Request,
    response: Response,
    db: DbSession,
) -> Teacher:
    teacher = (
        db.query(Teacher)
        .filter(Teacher.username == normalize_username(payload.username))
        .first()
    )
    if teacher is None or not verify_password(payload.password, teacher.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Username atau password salah.",
        )
    raw_token = create_session(db, teacher)
    teacher.last_login_at = datetime.now(timezone.utc)
    db.commit()
    set_session_cookie(request, response, raw_token)
    return teacher


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, db: DbSession) -> Response:
    revoke_session(db, request.cookies.get("koreksi_session"))
    clear_session_cookie(request, response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me", response_model=TeacherOut)
def me(teacher: CurrentTeacher) -> Teacher:
    return teacher


@router.post("/teachers", response_model=TeacherOut, status_code=status.HTTP_201_CREATED)
def create_teacher(
    payload: TeacherRegister,
    db: DbSession,
    _teacher: CurrentTeacher,
) -> Teacher:
    """Guru yang sudah login dapat mendaftarkan akun guru lain."""
    return _create_teacher(db, payload)


@router.get("/teachers", response_model=list[TeacherOut])
def list_teachers(db: DbSession, _teacher: CurrentTeacher) -> list[Teacher]:
    return db.query(Teacher).order_by(Teacher.full_name.asc()).all()

