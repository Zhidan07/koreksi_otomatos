import os
import re
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parents[2]
WORKSPACE_DIR = BASE_DIR.parent
IS_SERVERLESS = bool(os.getenv("VERCEL") or os.getenv("AWS_LAMBDA_FUNCTION_NAME"))
DEFAULT_STORAGE_DIR = Path("/tmp/koreksi_storage") if IS_SERVERLESS else (BASE_DIR / "storage")


class Settings(BaseSettings):
    """Konfigurasi utama aplikasi backend."""

    app_name: str = "Koreksi Otomatos API"
    app_version: str = "0.3.1"
    api_prefix: str = "/api/v1"

    database_url: str = (
        "sqlite:////tmp/koreksi.db"
        if IS_SERVERLESS
        else f"sqlite:///{(BASE_DIR / 'koreksi.db').as_posix()}"
    )
    storage_dir: Path = DEFAULT_STORAGE_DIR
    env_file_target: Path = WORKSPACE_DIR / ".env"
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    cors_origin_regex: str = r"^https://.*\.vercel\.app$"
    max_upload_mb: int = 20
    auto_seed_roster: bool = True

    # Konfigurasi AI Analyzer (opsional, mendukung Gemini / OpenAI-compatible / Ollama / Lokal)
    ai_provider: str = "auto"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-4-hydrogen"
    openai_api_key: str | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"

    model_config = SettingsConfigDict(
        env_file=(str(WORKSPACE_DIR / ".env"), str(BASE_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def uploads_dir(self) -> Path:
        return self.storage_dir / "uploads"

    @property
    def overlays_dir(self) -> Path:
        return self.storage_dir / "overlays"

    @property
    def templates_dir(self) -> Path:
        return self.storage_dir / "templates"

    @property
    def question_sheets_dir(self) -> Path:
        return self.storage_dir / "question_sheets"


settings = Settings()


def _upsert_env_line(content: str, key: str, value: str) -> str:
    pattern = re.compile(rf"^{re.escape(key)}=.*$", re.MULTILINE)
    replacement = f"{key}={value}"
    if pattern.search(content):
        return pattern.sub(replacement, content)
    suffix = "" if not content or content.endswith("\n") else "\n"
    return f"{content}{suffix}{replacement}\n"


def update_runtime_gemini_config(
    api_key: str | None = None,
    model_name: str | None = None,
    clear_key: bool = False,
) -> None:
    """Memperbarui GEMINI_API_KEY & GEMINI_MODEL di memori aktif sekaligus menyimpannya ke .env."""
    if clear_key:
        settings.gemini_api_key = None
    elif api_key is not None and api_key.strip():
        settings.gemini_api_key = api_key.strip()

    if model_name is not None and model_name.strip():
        settings.gemini_model = model_name.strip()

    env_path = settings.env_file_target
    example_path = WORKSPACE_DIR / ".env.example"
    if env_path.exists():
        raw = env_path.read_text(encoding="utf-8")
    elif example_path.exists():
        raw = example_path.read_text(encoding="utf-8")
    else:
        raw = ""

    raw = _upsert_env_line(raw, "GEMINI_API_KEY", settings.gemini_api_key or "")
    raw = _upsert_env_line(raw, "GEMINI_MODEL", settings.gemini_model)
    try:
        env_path.parent.mkdir(parents=True, exist_ok=True)
        env_path.write_text(raw, encoding="utf-8")
    except OSError:
        # Pada lingkungan serverless read-only (mis. Vercel), simpan di memori instance aktif
        pass
