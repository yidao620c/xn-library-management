from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from ..core.config import settings
from ..models import Book, Message, Reservation


def _promote_next(
    db: Session,
    book: Book,
    created_by: int | None = None,
    take_from_shelf: bool = False,
) -> bool:
    hold = (
        db.query(Reservation)
        .filter(Reservation.book_id == book.id, Reservation.status == "waiting")
        .order_by(Reservation.created_at.asc(), Reservation.id.asc())
        .first()
    )
    if hold is None:
        return False
    if take_from_shelf:
        if book.available_copies <= 0:
            return False
        book.available_copies -= 1

    now = datetime.now()
    hold.status = "ready"
    hold.ready_at = now
    hold.expires_at = now + timedelta(days=settings.HOLD_DAYS)
    db.add(Message(
        title="预约图书可取",
        content=f"您预约的《{book.title}》已到馆并保留，请在 {hold.expires_at:%Y-%m-%d %H:%M} 前借阅。",
        target_user_id=hold.user_id,
        created_by=created_by,
    ))
    return True


def expire_ready_holds(db: Session) -> None:
    now = datetime.now()
    expired = (
        db.query(Reservation)
        .filter(Reservation.status == "ready", Reservation.expires_at < now)
        .all()
    )
    for hold in expired:
        hold.status = "expired"
        hold.finished_at = now
        book = hold.book
        if not _promote_next(db, book):
            book.available_copies = min(book.total_copies, book.available_copies + 1)
        db.add(Message(
            title="预约保留期已过",
            content=f"您预约的《{book.title}》超过保留期，本次预约已结束。",
            target_user_id=hold.user_id,
        ))


def handle_returned_copy(db: Session, book: Book, admin_id: int | None = None) -> None:
    waiting_count = (
        db.query(Reservation)
        .filter(Reservation.book_id == book.id, Reservation.status == "waiting")
        .count()
    )
    if waiting_count > 0:
        _promote_next(db, book, created_by=admin_id)
    else:
        book.available_copies = min(book.total_copies, book.available_copies + 1)


def cancel_hold(db: Session, hold: Reservation) -> None:
    now = datetime.now()
    hold.status = "cancelled"
    hold.finished_at = now
    if hold.ready_at is not None and not _promote_next(db, hold.book):
        hold.book.available_copies = min(hold.book.total_copies, hold.book.available_copies + 1)


def mark_ready_from_shelf(db: Session, book: Book, admin_id: int | None = None) -> bool:
    return _promote_next(db, book, created_by=admin_id, take_from_shelf=True)
