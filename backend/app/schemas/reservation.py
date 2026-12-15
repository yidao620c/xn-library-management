from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ReservationIn(BaseModel):
    bookId: int


class ReservationUserBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    nickname: str


class ReservationBookBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    author: str
    cover: str | None


class ReservationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: int
    userId: int = Field(validation_alias="user_id")
    user: ReservationUserBrief
    bookId: int = Field(validation_alias="book_id")
    book: ReservationBookBrief
    status: str
    createdAt: datetime = Field(validation_alias="created_at")
    readyAt: datetime | None = Field(default=None, validation_alias="ready_at")
    expiresAt: datetime | None = Field(default=None, validation_alias="expires_at")
    finishedAt: datetime | None = Field(default=None, validation_alias="finished_at")
