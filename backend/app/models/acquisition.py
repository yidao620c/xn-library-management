from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..db.database import Base


ACQUISITION_STATUS = ("pending", "approved", "purchased", "rejected")


class AcquisitionRequest(Base):
    __tablename__ = "acquisition_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200), index=True)
    author: Mapped[str] = mapped_column(String(100), default="")
    isbn: Mapped[str] = mapped_column(String(20), default="")
    publisher: Mapped[str] = mapped_column(String(100), default="")
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    admin_note: Mapped[str] = mapped_column(Text, default="")
    book_id: Mapped[Optional[int]] = mapped_column(ForeignKey("books.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    handled_at: Mapped[Optional[datetime]] = mapped_column(DateTime, default=None)
    handled_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id"), nullable=True)

    user = relationship("User", foreign_keys=[user_id], lazy="joined")
    book = relationship("Book", lazy="joined")
