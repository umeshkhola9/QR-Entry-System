import os

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import declarative_base, sessionmaker


DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL environment variable is not set.")

# Render commonly supplies postgres:// or postgresql://. Force the driver
# installed in requirements.txt so SQLAlchemy never guesses psycopg v3.
try:
    parsed_url = make_url(DATABASE_URL)
except Exception as exc:
    raise RuntimeError("DATABASE_URL is invalid. Check the database URL in Render environment settings.") from exc

if parsed_url.drivername in {"postgres", "postgresql", "postgresql+psycopg", "postgresql+psycopg2"}:
    DATABASE_URL = parsed_url.set(drivername="postgresql+psycopg2").render_as_string(hide_password=False)
elif parsed_url.drivername.startswith("postgresql+"):
    raise RuntimeError(
        f"Unsupported PostgreSQL driver in DATABASE_URL: {parsed_url.drivername}. "
        "Use a standard postgres:// or postgresql:// URL."
    )

engine = create_engine(DATABASE_URL, pool_pre_ping=True)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
