from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..core.deps import get_current_admin, get_current_user
from ..db.database import get_db
from ..models import Book, Borrow, Reservation, User
from ..schemas.common import Page
from ..schemas.reservation import ReservationIn, ReservationOut
from ..services.fines import has_unpaid_fines
from ..services.holds import cancel_hold, expire_ready_holds, mark_ready_from_shelf

router = APIRouter(prefix="/reservations", tags=["预约"])


def _to_out(hold: Reservation) -> ReservationOut:
    return ReservationOut.model_validate(hold)


def _apply_filters(query, status: str):
    if status == "active":
        return query.filter(Reservation.status.in_(("waiting", "ready")))
    if status:
        return query.filter(Reservation.status == status)
    return query


@router.post("", response_model=ReservationOut)
def create_reservation(
    data: ReservationIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    expire_ready_holds(db)
    book = db.get(Book, data.bookId)
    if book is None:
        raise HTTPException(status_code=404, detail="图书不存在")
    if book.available_copies > 0:
        raise HTTPException(status_code=400, detail="该书当前有在馆复本，可直接借阅")
    active_borrow = (
        db.query(Borrow)
        .filter(
            Borrow.user_id == user.id,
            Borrow.book_id == book.id,
            Borrow.status != "returned",
        )
        .first()
    )
    if active_borrow is not None:
        raise HTTPException(status_code=400, detail="您正在借阅此书，不能预约")
    exists = (
        db.query(Reservation)
        .filter(
            Reservation.user_id == user.id,
            Reservation.book_id == book.id,
            Reservation.status.in_(("waiting", "ready")),
        )
        .first()
    )
    if exists is not None:
        raise HTTPException(status_code=400, detail="您已预约此书，请勿重复提交")
    if has_unpaid_fines(db, user.id):
        raise HTTPException(status_code=400, detail="您有未结清违约金，暂不能预约")

    hold = Reservation(user_id=user.id, book_id=book.id, status="waiting")
    db.add(hold)
    db.commit()
    db.refresh(hold)
    return _to_out(hold)


@router.get("/my", response_model=Page[ReservationOut])
def my_reservations(
    status: str = "",
    page: int = 1,
    size: int = 10,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    expire_ready_holds(db)
    query = _apply_filters(db.query(Reservation).filter(Reservation.user_id == user.id), status)
    total = query.count()
    holds = query.order_by(Reservation.created_at.desc()).offset((page - 1) * size).limit(size).all()
    return Page(items=[_to_out(h) for h in holds], total=total, page=page, size=size)


@router.get("", response_model=Page[ReservationOut])
def list_reservations(
    status: str = "",
    keyword: str = "",
    page: int = 1,
    size: int = 10,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    expire_ready_holds(db)
    query = _apply_filters(db.query(Reservation), status)
    if keyword:
        like = f"%{keyword.strip()}%"
        query = query.join(User, Reservation.user_id == User.id).join(Book, Reservation.book_id == Book.id)
        query = query.filter(or_(User.username.ilike(like), User.nickname.ilike(like), Book.title.ilike(like)))
    total = query.count()
    holds = query.order_by(Reservation.created_at.desc()).offset((page - 1) * size).limit(size).all()
    return Page(items=[_to_out(h) for h in holds], total=total, page=page, size=size)


@router.post("/{reservation_id}/cancel", response_model=ReservationOut)
def cancel_reservation(
    reservation_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    hold = db.get(Reservation, reservation_id)
    if hold is None:
        raise HTTPException(status_code=404, detail="预约不存在")
    if hold.user_id != user.id and user.role != "admin":
        raise HTTPException(status_code=403, detail="只能取消自己的预约")
    if hold.status not in ("waiting", "ready"):
        raise HTTPException(status_code=400, detail="该预约已结束，不能取消")
    cancel_hold(db, hold)
    db.commit()
    db.refresh(hold)
    return _to_out(hold)


@router.post("/{reservation_id}/ready", response_model=ReservationOut)
def mark_ready(
    reservation_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    hold = db.get(Reservation, reservation_id)
    if hold is None:
        raise HTTPException(status_code=404, detail="预约不存在")
    if hold.status != "waiting":
        raise HTTPException(status_code=400, detail="只有排队中的预约可以置为可取")
    first = (
        db.query(Reservation)
        .filter(Reservation.book_id == hold.book_id, Reservation.status == "waiting")
        .order_by(Reservation.created_at.asc(), Reservation.id.asc())
        .first()
    )
    if first is None or first.id != hold.id:
        raise HTTPException(status_code=400, detail="只能按排队顺序处理队首预约")
    if not mark_ready_from_shelf(db, hold.book, admin.id):
        raise HTTPException(status_code=400, detail="该书没有在馆复本，不能置为可取")
    db.commit()
    db.refresh(hold)
    return _to_out(hold)
