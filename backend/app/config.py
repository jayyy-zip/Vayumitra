"""Application configuration loaded from environment variables (100% open-source stack)."""

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for the Clean Air & Smog Co-Pilot backend."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Clean Air & Smog Co-Pilot API"
    app_version: str = "0.1.0"
    app_env: str = Field(default="development")
    log_level: str = Field(default="INFO")

    # Database: PostgreSQL + pgvector in Docker/Prod, SQLite adapter for local dev/tests
    database_url: str = Field(default="sqlite+aiosqlite:///./cleanair_local.db")

    # Open-weight LLM inference (Ollama dev / vLLM prod)
    ollama_base_url: str = Field(default="http://localhost:11434")
    ollama_model: str = Field(default="qwen3:8b")

    # Open-data environmental endpoints
    open_meteo_air_url: str = Field(
        default="https://air-quality-api.open-meteo.com/v1/air-quality"
    )
    open_meteo_weather_url: str = Field(
        default="https://api.open-meteo.com/v1/forecast"
    )
    openaq_api_url: str = Field(default="https://api.openaq.org/v3")
    openaq_api_key: str = Field(default="")

    # Ground sensor search radius in km
    openaq_max_radius_km: float = Field(default=15.0, ge=0.5, le=25.0)
    http_timeout_seconds: float = Field(default=10.0, ge=1.0, le=60.0)

    # Strict CORS origins (comma-separated in ALLOWED_ORIGINS env var)
    allowed_origins_raw: str = Field(
        default="http://localhost:3000,http://127.0.0.1:5500,http://127.0.0.1:8000,https://vayumitra-copilot.onrender.com",
        validation_alias="ALLOWED_ORIGINS",
    )

    @property
    def allowed_origins(self) -> list[str]:
        """Return parsed list of allowed CORS origins."""
        return [o.strip() for o in self.allowed_origins_raw.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
