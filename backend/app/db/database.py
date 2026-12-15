from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from ..core.config import settings

engine = create_engine(
    settings.DATABASE_URL,
    connect_args={"check_same_thread": False},
)

SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# SQLite 轻量迁移：create_all 只建新表，不会为旧表补列。
SQLITE_COLUMN_MIGRATIONS = {
    "books": {
        "location": "location VARCHAR(100) NOT NULL DEFAULT '主馆'",
        "call_number": "call_number VARCHAR(50) NOT NULL DEFAULT ''",
    },
    "borrows": {
        "renew_count": "renew_count INTEGER NOT NULL DEFAULT 0",
        "fine_cents": "fine_cents INTEGER NOT NULL DEFAULT 0",
        "fine_settled_at": "fine_settled_at DATETIME",
    },
}


def ensure_sqlite_schema() -> None:
    with engine.begin() as conn:
        tables = {
            row[0]
            for row in conn.execute(text("SELECT name FROM sqlite_master WHERE type='table'"))
        }
        for table, columns in SQLITE_COLUMN_MIGRATIONS.items():
            if table not in tables:
                continue
            existing = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}
            if not existing:
                continue
            for name, ddl in columns.items():
                if name not in existing:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {ddl}"))
            if table == "borrows":
                # 旧版“归还待确认”流程已移除，未完成记录回到借阅中。
                conn.execute(text("UPDATE borrows SET status='borrowed' WHERE status='returning'"))
