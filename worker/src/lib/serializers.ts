import type {
  AcquisitionRow,
  BookRow,
  BorrowRow,
  CategoryRow,
  MessageRow,
  ReservationRow,
  ReviewRow,
  UserRow,
} from '../db/schema';

/** 与原 FastAPI schemas 一一对应：字段名、可空性与嵌套对象都保持不变 */

type UserBriefRow = Pick<UserRow, 'id' | 'username' | 'nickname' | 'avatar'>;
type BookBriefRow = Pick<BookRow, 'id' | 'title' | 'author' | 'isbn' | 'cover'>;
type ShelfBookRow = Pick<BookRow, 'id' | 'title' | 'author' | 'cover'>;

export function userBrief(u: UserBriefRow) {
  return { id: u.id, username: u.username, nickname: u.nickname, avatar: u.avatar };
}

/** 借阅/预约/荐购记录里的读者摘要（无头像） */
export function userRef(u: Pick<UserRow, 'id' | 'username' | 'nickname'>) {
  return { id: u.id, username: u.username, nickname: u.nickname };
}

export function userOut(u: UserRow) {
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    email: u.email,
    phone: u.phone,
    avatar: u.avatar,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt,
  };
}

export function bookBrief(b: BookBriefRow) {
  return { id: b.id, title: b.title, author: b.author, isbn: b.isbn, cover: b.cover };
}

/** 借阅/预约记录里的图书摘要（无 ISBN） */
export function shelfBook(b: ShelfBookRow) {
  return { id: b.id, title: b.title, author: b.author, cover: b.cover };
}

export interface BookStats {
  ratingAvg: number;
  ratingCount: number;
  reservationCount: number;
}

export const emptyStats: BookStats = { ratingAvg: 0, ratingCount: 0, reservationCount: 0 };

export function bookOut(b: BookRow, categoryName: string | null, stats: BookStats) {
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    isbn: b.isbn,
    publisher: b.publisher,
    description: b.description,
    categoryId: b.categoryId,
    categoryName,
    cover: b.cover,
    location: b.location,
    callNumber: b.callNumber,
    tags: b.tags ? b.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
    totalCopies: b.totalCopies,
    availableCopies: b.availableCopies,
    ratingAvg: stats.ratingAvg,
    ratingCount: stats.ratingCount,
    reservationCount: stats.reservationCount,
    createdAt: b.createdAt,
  };
}

export const isBorrowOverdue = (b: Pick<BorrowRow, 'status' | 'dueDate'>, now: string) =>
  b.status !== 'returned' && b.dueDate < now;

export function borrowOut(
  b: BorrowRow,
  user: Pick<UserRow, 'id' | 'username' | 'nickname'>,
  book: ShelfBookRow,
  now: string,
) {
  return {
    id: b.id,
    userId: b.userId,
    user: userRef(user),
    bookId: b.bookId,
    book: shelfBook(book),
    status: b.status,
    overdue: isBorrowOverdue(b, now),
    borrowedAt: b.borrowedAt,
    dueDate: b.dueDate,
    returnedAt: b.returnedAt,
    remindedAt: b.remindedAt,
    renewCount: b.renewCount,
    fineCents: b.fineCents,
    fineSettledAt: b.fineSettledAt,
  };
}

export function reservationOut(
  r: ReservationRow,
  user: Pick<UserRow, 'id' | 'username' | 'nickname'>,
  book: ShelfBookRow,
) {
  return {
    id: r.id,
    userId: r.userId,
    user: userRef(user),
    bookId: r.bookId,
    book: shelfBook(book),
    status: r.status,
    createdAt: r.createdAt,
    readyAt: r.readyAt,
    expiresAt: r.expiresAt,
    finishedAt: r.finishedAt,
  };
}

export function categoryOut(c: CategoryRow, bookCount: number) {
  return { id: c.id, name: c.name, description: c.description, bookCount, createdAt: c.createdAt };
}

export function reviewOut(r: ReviewRow, user: UserBriefRow) {
  return {
    id: r.id,
    bookId: r.bookId,
    user: userBrief(user),
    rating: r.rating,
    content: r.content,
    createdAt: r.createdAt,
  };
}

export function acquisitionOut(
  a: AcquisitionRow,
  user: Pick<UserRow, 'id' | 'username' | 'nickname'>,
  book: Pick<BookRow, 'id' | 'title'> | null,
) {
  return {
    id: a.id,
    userId: a.userId,
    user: userRef(user),
    title: a.title,
    author: a.author,
    isbn: a.isbn,
    publisher: a.publisher,
    reason: a.reason,
    status: a.status,
    adminNote: a.adminNote,
    bookId: a.bookId,
    book: book ? { id: book.id, title: book.title } : null,
    createdAt: a.createdAt,
    handledAt: a.handledAt,
  };
}

export function messageOut(
  m: Pick<MessageRow, 'id' | 'title' | 'content' | 'targetUserId' | 'createdAt'>,
  extra: { targetUsername?: string | null; isRead?: boolean } = {},
) {
  return {
    id: m.id,
    title: m.title,
    content: m.content,
    targetUserId: m.targetUserId,
    targetUsername: extra.targetUsername ?? null,
    isRead: extra.isRead ?? false,
    createdAt: m.createdAt,
  };
}
