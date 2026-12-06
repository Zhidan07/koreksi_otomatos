import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.database import Base, get_db
from app.main import create_app

FIRST_TEACHER = {
    "username": "ustadz.ahmad",
    "full_name": "Ustadz Ahmad Fauzi",
    "password": "rahasia123",
}


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_auth.db"
    test_engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False},
    )
    testing_session_local = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    monkeypatch.setattr(settings, "storage_dir", tmp_path / "storage")
    monkeypatch.setattr(settings, "auto_seed_roster", False)
    monkeypatch.setattr(settings, "env_file_target", tmp_path / ".env")

    def override_get_db():
        db = testing_session_local()
        try:
            yield db
        finally:
            db.close()

    app = create_app()
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client


def test_data_endpoints_require_login(client: TestClient):
    assert client.get("/api/v1/exams").status_code == 401
    assert client.get("/api/v1/students").status_code == 401
    assert client.get("/api/v1/subjects").status_code == 401
    assert client.get("/health").status_code == 200

    status_res = client.get("/api/v1/auth/status")
    assert status_res.status_code == 200
    assert status_res.json() == {"has_teacher": False, "teacher": None}


def test_bootstrap_register_login_and_logout(client: TestClient):
    res = client.post("/api/v1/auth/register", json=FIRST_TEACHER)
    assert res.status_code == 201, res.text
    assert res.json()["username"] == "ustadz.ahmad"

    # Registrasi bootstrap langsung membuat sesi aktif.
    assert client.get("/api/v1/auth/me").json()["full_name"] == "Ustadz Ahmad Fauzi"
    assert client.get("/api/v1/exams").status_code == 200
    assert client.get("/api/v1/auth/status").json()["has_teacher"] is True

    # Akun kedua tidak boleh dibuat lewat jalur publik.
    second = client.post(
        "/api/v1/auth/register",
        json={"username": "guru.lain", "full_name": "Guru Lain", "password": "rahasia456"},
    )
    assert second.status_code == 403

    assert client.post("/api/v1/auth/logout").status_code == 204
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/exams").status_code == 401

    wrong = client.post(
        "/api/v1/auth/login",
        json={"username": "ustadz.ahmad", "password": "salahbanget"},
    )
    assert wrong.status_code == 401
    assert wrong.json()["detail"] == "Username atau password salah."

    ok = client.post(
        "/api/v1/auth/login",
        json={"username": "USTADZ.AHMAD", "password": "rahasia123"},
    )
    assert ok.status_code == 200
    assert client.get("/api/v1/auth/me").json()["username"] == "ustadz.ahmad"


def test_logged_in_teacher_can_add_another_account(client: TestClient):
    assert client.post("/api/v1/auth/register", json=FIRST_TEACHER).status_code == 201

    created = client.post(
        "/api/v1/auth/teachers",
        json={"username": "guru.kedua", "full_name": "Guru Kedua", "password": "rahasia789"},
    )
    assert created.status_code == 201, created.text
    assert created.json()["username"] == "guru.kedua"

    teachers = client.get("/api/v1/auth/teachers").json()
    assert [t["username"] for t in teachers] == ["guru.kedua", "ustadz.ahmad"]

    duplicate = client.post(
        "/api/v1/auth/teachers",
        json={"username": "guru.kedua", "full_name": "Duplikat", "password": "rahasia789"},
    )
    assert duplicate.status_code == 400

    client.post("/api/v1/auth/logout")
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "guru.kedua", "password": "rahasia789"},
    )
    assert login.status_code == 200
    assert client.get("/api/v1/auth/me").json()["full_name"] == "Guru Kedua"


def test_short_password_is_rejected(client: TestClient):
    res = client.post(
        "/api/v1/auth/register",
        json={"username": "guru.baru", "full_name": "Guru Baru", "password": "pendek"},
    )
    assert res.status_code == 422
