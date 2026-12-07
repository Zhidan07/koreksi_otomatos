from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request, Response, status

from app.models.auth import Teacher, TeacherSession
from app.schemas.auth import (
    AuthStatus,
    RecoveryCodeOut,
    TeacherChangePassword,
    TeacherForgotPassword,
    TeacherLogin,
    TeacherOut,
    TeacherRegenerateRecovery,
    TeacherRegister,
    TeacherWithRecoveryOut,
)
from app.services.teacher_auth import (
    CurrentTeacher,
    DbSession,
    OptionalTeacher,
    clear_session_cookie,
    create_session,
    generate_recovery_code,
    hash_password,
    normalize_recovery_code,
    normalize_username,
    revoke_session,
    set_session_cookie,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _create_teacher(db: DbSession, payload: TeacherRegister) -> tuple[Teacher, str]:
    username = normalize_username(payload.username)
    exists = db.query(Teacher).filter(Teacher.username == username).first()
    if exists is not None:
        raise HTTPException(
            status_code=400,
            detail=f"Username '{username}' sudah dipakai guru lain.",
        )
    recovery_code = generate_recovery_code()
    teacher = Teacher(
        username=username,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        recovery_code_hash=hash_password(normalize_recovery_code(recovery_code)),
    )
    db.add(teacher)
    db.commit()
    db.refresh(teacher)
    return teacher, recovery_code


@router.get("/status", response_model=AuthStatus)
def auth_status(db: DbSession, teacher: OptionalTeacher) -> AuthStatus:
    return AuthStatus(
        has_teacher=db.query(Teacher).count() > 0,
        teacher=TeacherOut.model_validate(teacher) if teacher is not None else None,
    )


@router.post(
    "/register",
    response_model=TeacherWithRecoveryOut,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: TeacherRegister,
    request: Request,
    response: Response,
    db: DbSession,
) -> dict:
    """Mendaftarkan akun guru mandiri dan mengembalikan kode pemulihan satu kali."""
    teacher, recovery_code = _create_teacher(db, payload)
    raw_token = create_session(db, teacher)
    teacher.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(teacher)
    set_session_cookie(request, response, raw_token)
    out = TeacherOut.model_validate(teacher).model_dump()
    out["recovery_code"] = recovery_code
    return out


@router.post("/forgot-password", response_model=TeacherWithRecoveryOut)
def forgot_password(
    payload: TeacherForgotPassword,
    request: Request,
    response: Response,
    db: DbSession,
) -> dict:
    """Mereset password memakai kode pemulihan akun, merotasi kode, dan login ulang."""
    teacher = (
        db.query(Teacher)
        .filter(Teacher.username == normalize_username(payload.username))
        .first()
    )
    clean_code = normalize_recovery_code(payload.recovery_code)
    if (
        teacher is None
        or not teacher.recovery_code_hash
        or not verify_password(clean_code, teacher.recovery_code_hash)
    ):
        raise HTTPException(
            status_code=400,
            detail="Username atau kode pemulihan tidak cocok.",
        )

    new_recovery_code = generate_recovery_code()
    teacher.password_hash = hash_password(payload.new_password)
    teacher.recovery_code_hash = hash_password(normalize_recovery_code(new_recovery_code))
    teacher.last_login_at = datetime.now(timezone.utc)
    db.query(TeacherSession).filter(TeacherSession.teacher_id == teacher.id).delete()
    db.commit()

    raw_token = create_session(db, teacher)
    db.refresh(teacher)
    set_session_cookie(request, response, raw_token)
    out = TeacherOut.model_validate(teacher).model_dump()
    out["recovery_code"] = new_recovery_code
    return out


@router.post("/change-password", response_model=TeacherOut)
def change_password(
    payload: TeacherChangePassword,
    db: DbSession,
    teacher: CurrentTeacher,
) -> Teacher:
    """Mengganti password akun guru yang sedang login."""
    if not verify_password(payload.current_password, teacher.password_hash):
        raise HTTPException(status_code=400, detail="Password saat ini salah.")
    teacher.password_hash = hash_password(payload.new_password)
    db.commit()
    db.refresh(teacher)
    return teacher


@router.post("/recovery-code/regenerate", response_model=RecoveryCodeOut)
def regenerate_recovery_code(
    payload: TeacherRegenerateRecovery,
    db: DbSession,
    teacher: CurrentTeacher,
) -> RecoveryCodeOut:
    """Membuat kode pemulihan baru bagi guru yang sedang login (dengan verifikasi password)."""
    if not verify_password(payload.password, teacher.password_hash):
        raise HTTPException(status_code=400, detail="Password konfirmasi salah.")
    code = generate_recovery_code()
    teacher.recovery_code_hash = hash_password(normalize_recovery_code(code))
    db.commit()
    return RecoveryCodeOut(recovery_code=code)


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
    teacher, _ = _create_teacher(db, payload)
    return teacher


@router.get("/teachers", response_model=list[TeacherOut])
def list_teachers(db: DbSession, _teacher: CurrentTeacher) -> list[Teacher]:
    return db.query(Teacher).order_by(Teacher.full_name.asc()).all()

