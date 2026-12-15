from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class AcquisitionIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=100)
    isbn: str = Field(default="", max_length=20)
    publisher: str = Field(default="", max_length=100)
    reason: str = Field(min_length=1, max_length=1000)


class AcquisitionStatusIn(BaseModel):
    status: str = Field(pattern="^(pending|approved|purchased|rejected)$")
    adminNote: str = Field(default="", max_length=1000)
    bookId: int | None = None


class AcquisitionUserBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    nickname: str


class AcquisitionBookBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str


class AcquisitionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: int
    userId: int = Field(validation_alias="user_id")
    user: AcquisitionUserBrief
    title: str
    author: str
    isbn: str
    publisher: str
    reason: str
    status: str
    adminNote: str = Field(default="", validation_alias="admin_note")
    bookId: int | None = Field(default=None, validation_alias="book_id")
    book: AcquisitionBookBrief | None
    createdAt: datetime = Field(validation_alias="created_at")
    handledAt: datetime | None = Field(default=None, validation_alias="handled_at")
