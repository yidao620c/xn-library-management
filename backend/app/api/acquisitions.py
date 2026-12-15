from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..core.deps import get_current_admin, get_current_user
from ..db.database import get_db
from ..models import AcquisitionRequest, Book, Message, User
from ..schemas.acquisition import AcquisitionIn, AcquisitionOut, AcquisitionStatusIn
from ..schemas.common import Page

router = APIRouter(prefix="/acquisitions", tags=["采访荐购"])


STATUS_TEXT = {
    "pending": "待处理",
    "approved": "已采纳",
    "purchased": "已购入",
    "rejected": "不予采购",
}


def _apply_filters(query, status: str):
    return query.filter(AcquisitionRequest.status == status) if status else query


@router.post("", response_model=AcquisitionOut)
def create_acquisition(
    data: AcquisitionIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    request = AcquisitionRequest(
        user_id=user.id,
        title=data.title.strip(),
        author=data.author.strip(),
        isbn=data.isbn.strip(),
        publisher=data.publisher.strip(),
        reason=data.reason.strip(),
        status="pending",
        admin_note="",
    )
    db.add(request)
    db.commit()
    db.refresh(request)
    return AcquisitionOut.model_validate(request)


@router.get("/my", response_model=Page[AcquisitionOut])
def my_acquisitions(
    status: str = "",
    page: int = 1,
    size: int = 10,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = _apply_filters(
        db.query(AcquisitionRequest).filter(AcquisitionRequest.user_id == user.id), status
    )
    total = query.count()
    items = (
        query.order_by(AcquisitionRequest.created_at.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    return Page(items=[AcquisitionOut.model_validate(x) for x in items], total=total, page=page, size=size)


@router.get("", response_model=Page[AcquisitionOut])
def list_acquisitions(
    status: str = "",
    keyword: str = "",
    page: int = 1,
    size: int = 10,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    query = _apply_filters(db.query(AcquisitionRequest), status)
    if keyword:
        like = f"%{keyword.strip()}%"
        query = query.join(User, AcquisitionRequest.user_id == User.id)
        query = query.filter(or_(
            AcquisitionRequest.title.ilike(like),
            AcquisitionRequest.author.ilike(like),
            AcquisitionRequest.isbn.ilike(like),
            User.username.ilike(like),
            User.nickname.ilike(like),
        ))
    total = query.count()
    items = (
        query.order_by(AcquisitionRequest.created_at.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    return Page(items=[AcquisitionOut.model_validate(x) for x in items], total=total, page=page, size=size)


@router.put("/{request_id}/status", response_model=AcquisitionOut)
def update_status(
    request_id: int,
    data: AcquisitionStatusIn,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    request = db.get(AcquisitionRequest, request_id)
    if request is None:
        raise HTTPException(status_code=404, detail="荐购记录不存在")
    linked_book = None
    if data.bookId:
        linked_book = db.get(Book, data.bookId)
        if linked_book is None:
            raise HTTPException(status_code=400, detail="关联图书不存在")
        if data.status != "purchased":
            raise HTTPException(status_code=400, detail="只有已购入状态可以关联馆藏图书")

    old_status = request.status
    request.status = data.status
    request.admin_note = data.adminNote.strip()
    request.book_id = (
        linked_book.id
        if linked_book
        else (request.book_id if data.status == "purchased" else None)
    )
    request.handled_by = None if data.status == "pending" else admin.id
    request.handled_at = datetime.now() if data.status != "pending" else None
    if data.status != "pending" and data.status != old_status:
        note = f"处理备注：{request.admin_note}" if request.admin_note else "暂无备注。"
        db.add(Message(
            title=f"荐购处理结果：{STATUS_TEXT[data.status]}",
            content=f"您荐购的《{request.title}》处理结果为“{STATUS_TEXT[data.status]}”。{note}",
            target_user_id=request.user_id,
            created_by=admin.id,
        ))
    db.commit()
    db.refresh(request)
    return AcquisitionOut.model_validate(request)
