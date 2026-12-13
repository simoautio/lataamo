from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class RuntimeConfig(BaseSettings):
    """Process-level bootstrap configuration loaded from environment variables."""

    model_config = SettingsConfigDict(env_prefix="LATAAMO_", env_file=".env", extra="ignore")

    db_path: Path = Path("./data/lataamo.db")
    password: str = ""
    http_host: str = "0.0.0.0"
    http_port: int = 7070
    ocpp_host: str = "0.0.0.0"
    ocpp_port: int = 8887
    ocpp_cert: str = ""
    ocpp_key: str = ""
    ocpp_password: str = ""
    ocpp_allow_public: bool = False
    log_level: str = "INFO"
    static_dir: Path | None = None
    default_timezone: str = "Europe/Helsinki"


runtime_config = RuntimeConfig()
