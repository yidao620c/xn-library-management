from datetime import datetime
import math

from sqlalchemy.orm import Session

from ..core.config import settings
from ..models import Borrow


def fine_cents_for(due_date: datetime, returned_at: datetime) -> int:
    overdue_seconds = (returned_at - due_date).total_seconds()
    if overdue_seconds <= 0:
        return 0
    days = math.ceil(overdue_seconds / 86400)
    return days * settings.FINE_CENTS_PER_DAY


def has_unpaid_fines(db: Session, user_id: int) -> bool:
    return (
        db.query(Borrow)
        .filter(
            Borrow.user_id == user_id,
            Borrow.fine_cents > 0,
            Borrow.fine_settled_at.is_(None),
        )
        .first()
        is not None
    )
