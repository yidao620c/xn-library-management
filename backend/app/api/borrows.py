from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..core.config import settings
from ..core.deps import get_current_admin, get_current_user
from ..db.database import get_db
from ..models import Book, Borrow, Message, Reservation, User
from ..schemas.borrow import BorrowIn, BorrowOut, FineActionIn
from ..schemas.common import Page
from ..services.fines import fine_cents_for, has_unpaid_fines
from ..services.holds import expire_ready_holds, handle_returned_copy

router = APIRouter(prefix="/borrows", tags=["借阅"])


def _is_overdue(b: Borrow) -> bool:
    return b.status != "returned" and b.due_date < datetime.now()


def _to_out(b: Borrow) -> BorrowOut:
    out = BorrowOut.model_validate(b)
    out.overdue = _is_overdue(b)
    return out


def _apply_filters(query, status: str):
    now = datetime.now()
    if status == "active":
        query = query.filter(Borrow.status != "returned")
    elif status == "borrowed":
        query = query.filter(Borrow.status == "borrowed")
    elif status == "returned":
        query = query.filter(Borrow.status == "returned")
    elif status == "overdue":
        query = query.filter(Borrow.status != "returned", Borrow.due_date < now)
    return query


@router.post("", response_model=BorrowOut)
def create_borrow(
    data: BorrowIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    expire_ready_holds(db)
    book = db.get(Book, data.bookId)
    if book is None:
        raise HTTPException(status_code=404, detail="图书不存在")
    active_same = (
        db.query(Borrow)
        .filter(
            Borrow.user_id == user.id,
            Borrow.book_id == book.id,
            Borrow.status != "returned",
        )
        .count()
    )
    if active_same > 0:
        raise HTTPException(status_code=400, detail="您已借阅此书且尚未归还")
    if has_unpaid_fines(db, user.id):
        raise HTTPException(status_code=400, detail="您有未结清违约金，请先到流通台处理")
    active_count = (
        db.query(Borrow)
        .filter(Borrow.user_id == user.id, Borrow.status != "returned")
        .count()
    )
    limit = settings.MAX_ACTIVE_BORROWS.get(user.role, 5)
    if active_count >= limit:
        role_label = {"user": "普通读者", "vip": "高额度读者", "admin": "管理员"}.get(user.role, user.role)
        raise HTTPException(
            status_code=400,
            detail=f"已达到 {role_label} 最大在借上限（{limit} 册），请先归还部分图书",
        )

    ready_hold = (
        db.query(Reservation)
        .filter(
            Reservation.user_id == user.id,
            Reservation.book_id == book.id,
            Reservation.status == "ready",
            Reservation.expires_at > datetime.now(),
        )
        .first()
    )
    if book.available_copies <= 0 and ready_hold is None:
        raise HTTPException(status_code=400, detail="该书已全部借出或被预约保留，可先加入预约队列")

    borrow = Borrow(
        user_id=user.id,
        book_id=book.id,
        status="borrowed",
        borrowed_at=datetime.now(),
        due_date=datetime.now() + timedelta(days=settings.LOAN_DAYS),
    )
    if ready_hold is not None:
        ready_hold.status = "borrowed"
        ready_hold.finished_at = datetime.now()
    else:
        # 条件更新让 SQLite 在写锁下复核在馆数，避免并发请求超借。
        updated = (
            db.query(Book)
            .filter(Book.id == book.id, Book.available_copies > 0)
            .update({Book.available_copies: Book.available_copies - 1}, synchronize_session=False)
        )
        if updated == 0:
            raise HTTPException(status_code=400, detail="该书已全部借出或被预约保留，可先加入预约队列")
    db.add(borrow)
    db.commit()
    db.refresh(borrow)
    return _to_out(borrow)


@router.get("/my", response_model=Page[BorrowOut])
def my_borrows(
    status: str = "",
    page: int = 1,
    size: int = 10,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = db.query(Borrow).filter(Borrow.user_id == user.id)
    query = _apply_filters(query, status)
    total = query.count()
    borrows = query.order_by(Borrow.borrowed_at.desc()).offset((page - 1) * size).limit(size).all()
    return Page(items=[_to_out(b) for b in borrows], total=total, page=page, size=size)


@router.get("/my/summary")
def my_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now()
    base = db.query(Borrow).filter(Borrow.user_id == user.id)
    borrowing = base.filter(Borrow.status != "returned").count()
    overdue = base.filter(Borrow.status != "returned", Borrow.due_date < now).count()
    returned = base.filter(Borrow.status == "returned").count()
    unpaid_fines = base.filter(
        Borrow.fine_cents > 0, Borrow.fine_settled_at.is_(None)
    ).count()
    return {
        "borrowing": borrowing,
        "overdue": overdue,
        "returned": returned,
        "unpaidFines": unpaid_fines,
    }


@router.get("", response_model=Page[BorrowOut])
def list_borrows(
    status: str = "",
    keyword: str = "",
    page: int = 1,
    size: int = 10,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    query = db.query(Borrow)
    query = _apply_filters(query, status)
    if keyword:
        like = f"%{keyword.strip()}%"
        query = query.join(User, Borrow.user_id == User.id).join(Book, Borrow.book_id == Book.id)
        query = query.filter(
            or_(User.username.ilike(like), User.nickname.ilike(like), Book.title.ilike(like))
        )
    total = query.count()
    borrows = query.order_by(Borrow.borrowed_at.desc()).offset((page - 1) * size).limit(size).all()
    return Page(items=[_to_out(b) for b in borrows], total=total, page=page, size=size)


@router.post("/{borrow_id}/renew", response_model=BorrowOut)
def renew_borrow(
    borrow_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    borrow = db.get(Borrow, borrow_id)
    if borrow is None:
        raise HTTPException(status_code=404, detail="借阅记录不存在")
    if borrow.user_id != user.id and user.role != "admin":
        raise HTTPException(status_code=403, detail="只能操作自己的借阅记录")
    if borrow.status != "borrowed":
        raise HTTPException(status_code=400, detail="只有借阅中的记录可以续借")
    if _is_overdue(borrow):
        raise HTTPException(status_code=400, detail="已逾期的图书不能续借，请先归还")
    if borrow.renew_count >= settings.MAX_RENEWALS:
        raise HTTPException(status_code=400, detail="该记录已达到续借次数上限")
    active_holds = (
        db.query(Reservation)
        .filter(
            Reservation.book_id == borrow.book_id,
            Reservation.status.in_(("waiting", "ready")),
        )
        .count()
    )
    if active_holds > 0:
        raise HTTPException(status_code=400, detail="该书有读者排队预约，不能续借")
    borrow.renew_count += 1
    borrow.due_date += timedelta(days=settings.RENEWAL_DAYS)
    db.commit()
    db.refresh(borrow)
    return _to_out(borrow)


@router.post("/{borrow_id}/return", response_model=BorrowOut)
def return_book(
    borrow_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    expire_ready_holds(db)
    borrow = db.get(Borrow, borrow_id)
    if borrow is None:
        raise HTTPException(status_code=404, detail="借阅记录不存在")
    if borrow.status != "borrowed":
        raise HTTPException(status_code=400, detail="该记录不是借阅中，不能归还")

    now = datetime.now()
    borrow.returned_at = now
    borrow.fine_cents = fine_cents_for(borrow.due_date, now)
    borrow.status = "returned"
    book = db.get(Book, borrow.book_id)
    if book:
        handle_returned_copy(db, book, admin.id)
    if borrow.fine_cents > 0:
        db.add(Message(
            title="图书逾期归还通知",
            content=(
                f"您归还的《{borrow.book.title}》已逾期，产生违约金 "
                f"{borrow.fine_cents / 100:.2f} 元，请到流通台结清。"
            ),
            target_user_id=borrow.user_id,
            created_by=admin.id,
        ))
    db.commit()
    db.refresh(borrow)
    return _to_out(borrow)


@router.post("/{borrow_id}/fine", response_model=BorrowOut)
def settle_fine(
    borrow_id: int,
    data: FineActionIn,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    borrow = db.get(Borrow, borrow_id)
    if borrow is None:
        raise HTTPException(status_code=404, detail="借阅记录不存在")
    if borrow.status != "returned" or borrow.fine_cents <= 0:
        raise HTTPException(status_code=400, detail="该记录没有违约金")
    if borrow.fine_settled_at is not None:
        raise HTTPException(status_code=400, detail="该违约金已处理")
    borrow.fine_settled_at = datetime.now()
    action_text = "已收缴" if data.action == "pay" else "已减免"
    db.add(Message(
        title="违约金处理结果",
        content=f"《{borrow.book.title}》的违约金 {borrow.fine_cents / 100:.2f} 元{action_text}。",
        target_user_id=borrow.user_id,
        created_by=admin.id,
    ))
    db.commit()
    db.refresh(borrow)
    return _to_out(borrow)


@router.post("/{borrow_id}/remind", response_model=BorrowOut)
def remind_return(
    borrow_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    borrow = db.get(Borrow, borrow_id)
    if borrow is None:
        raise HTTPException(status_code=404, detail="借阅记录不存在")
    if borrow.status == "returned":
        raise HTTPException(status_code=400, detail="该图书已归还，无需催还")
    borrow.reminded_at = datetime.now()
    overdue_text = "已逾期" if _is_overdue(borrow) else f"应还日期为 {borrow.due_date:%Y-%m-%d}"
    message = Message(
        title="图书催还通知",
        content=f"管理员提醒：您借阅的《{borrow.book.title}》{overdue_text}，请尽快归还。",
        target_user_id=borrow.user_id,
        created_by=admin.id,
    )
    db.add(message)
    db.commit()
    db.refresh(borrow)
    return _to_out(borrow)
