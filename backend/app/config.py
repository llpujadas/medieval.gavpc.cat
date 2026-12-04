from functools import lru_cache
from urllib.parse import quote_plus

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuració llegida de variables d'entorn / fitxer .env."""

    # Fitxers .env: l'arrel del projecte i (opcionalment) backend/.env, que té prioritat.
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    app_name: str = "Protecció Civil · Sala de Comandament"
    # Text petit sota el nom (opcional; buit = no es mostra)
    app_subtitle: str = ""
    # Escut/logotip: ruta pública (p. ex. /branding/escut.png, fitxer dins la carpeta branding/) o URL https
    app_logo: str = ""
    environment: str = "production"

    secret_key: str
    access_token_expire_minutes: int = 720

    # Base de dades: DATABASE_URL o bé les variables POSTGRES_*
    database_url: str | None = None
    postgres_user: str = "pcivil"
    postgres_password: str = ""
    postgres_db: str = "pcivil"
    postgres_host: str = "db"
    postgres_port: int = 5432

    cors_origins: str = ""
    public_base_url: str = ""

    first_admin_username: str | None = None
    first_admin_password: str | None = None
    first_admin_name: str = "Administrador"

    position_retention_days: int = 30
    auto_off_duty_hours: int = 8
    # Si es defineix, té prioritat sobre AUTO_OFF_DUTY_HOURS
    auto_off_duty_minutes: int | None = None
    # Retirat des de la sala: si el mòbil deixa d'enviar aquests minuts i després torna a enviar
    # (nou torn / l'endemà), es reactiva sol. Si no para d'enviar, continua retirat.
    duty_hold_resume_minutes: int = 30
    stale_after_seconds: int = 90
    offline_after_seconds: int = 300
    unit_separation_warning_m: int = 150

    map_default_lat: float = 41.3057
    map_default_lon: float = 2.0016
    map_default_zoom: int = 15

    @property
    def sqlalchemy_url(self) -> str:
        if self.database_url:
            url = self.database_url
            if url.startswith("postgres://"):
                url = "postgresql://" + url[len("postgres://"):]
            if url.startswith("postgresql://"):
                url = "postgresql+asyncpg://" + url[len("postgresql://"):]
            return url
        return (
            f"postgresql+asyncpg://{quote_plus(self.postgres_user)}:{quote_plus(self.postgres_password)}"
            f"@{self.postgres_host}:{self.postgres_port}/{quote_plus(self.postgres_db)}"
        )

    @property
    def auto_off_duty_after_minutes(self) -> int:
        return self.auto_off_duty_minutes if self.auto_off_duty_minutes is not None else self.auto_off_duty_hours * 60

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]


settings = get_settings()
