from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.services.teacher_auth import MIN_PASSWORD_LENGTH, normalize_username


class TeacherRegister(BaseModel):
    username: str = Field(..., min_length=3, max_length=80)
    full_name: str = Field(..., min_length=2, max_length=150)
    password: str = Field(..., min_length=MIN_PASSWORD_LENGTH, max_length=200)

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        cleaned = normalize_username(value)
        if " " in cleaned:
            raise ValueError("Username tidak boleh mengandung spasi.")
        if not cleaned.replace("_", "").replace(".", "").isalnum():
            raise ValueError("Username hanya boleh huruf, angka, titik, dan garis bawah.")
        return cleaned

    @field_validator("full_name")
    @classmethod
    def clean_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Nama lengkap tidak boleh kosong.")
        return cleaned


class TeacherLogin(BaseModel):
    username: str = Field(..., min_length=1, max_length=80)
    password: str = Field(..., min_length=1, max_length=200)

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        return normalize_username(value)


class TeacherOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    full_name: str
    has_recovery_code: bool = False
    created_at: datetime
    last_login_at: datetime | None = None


class TeacherWithRecoveryOut(TeacherOut):
    recovery_code: str


class RecoveryCodeOut(BaseModel):
    recovery_code: str


class TeacherForgotPassword(BaseModel):
    username: str = Field(..., min_length=1, max_length=80)
    recovery_code: str = Field(..., min_length=6, max_length=64)
    new_password: str = Field(..., min_length=MIN_PASSWORD_LENGTH, max_length=200)

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        return normalize_username(value)


class TeacherChangePassword(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=200)
    new_password: str = Field(..., min_length=MIN_PASSWORD_LENGTH, max_length=200)


class TeacherRegenerateRecovery(BaseModel):
    password: str = Field(..., min_length=1, max_length=200)


class AuthStatus(BaseModel):
    has_teacher: bool
    teacher: TeacherOut | None = None
