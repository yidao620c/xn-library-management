from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db.database import Base


class Book(Base):
    __tablename__ = "books"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200), index=True)
    author: Mapped[str] = mapped_column(String(100), default="")
    isbn: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    publisher: Mapped[str] = mapped_column(String(100), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    category_id: Mapped[Optional[int]] = mapped_column(ForeignKey("categories.id"), nullable=True)
    cover: Mapped[Optional[str]] = mapped_column(String(255), default=None)
    # 馆藏地与索书号：当前按复本聚合管理，逐册条码留给后续馆藏阶段
    location: Mapped[str] = mapped_column(String(100), default="主馆")
    call_number: Mapped[str] = mapped_column(String(50), default="")
    # 逗号分隔的标签
    tags: Mapped[str] = mapped_column(String(255), default="")
    total_copies: Mapped[int] = mapped_column(Integer, default=1)
    available_copies: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)

    category = relationship("Category", lazy="joined")
