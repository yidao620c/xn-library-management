import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// 时间列统一存 ISO-8601 UTC 文本（与 JS toISOString 一致：YYYY-MM-DDTHH:MM:SS.sssZ），字符串比较即时间比较。
const createdAt = () =>
  text('created_at')
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
const nullableTime = (name: string) => text(name);

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    username: text('username', { length: 50 }).notNull(),
    passwordHash: text('password_hash', { length: 128 }).notNull(),
    nickname: text('nickname', { length: 50 }).notNull().default(''),
    email: text('email', { length: 120 }).notNull().default(''),
    phone: text('phone', { length: 20 }).notNull().default(''),
    avatar: text('avatar', { length: 255 }),
    // 角色：admin / user / vip
    role: text('role', { length: 10 }).notNull().default('user'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_username_idx').on(t.username)],
);

export const categories = sqliteTable('categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name', { length: 50 }).notNull(),
  description: text('description').notNull().default(''),
  createdAt: createdAt(),
});

export const books = sqliteTable(
  'books',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title', { length: 200 }).notNull(),
    author: text('author', { length: 100 }).notNull().default(''),
    isbn: text('isbn', { length: 20 }).notNull(),
    publisher: text('publisher', { length: 100 }).notNull().default(''),
    description: text('description').notNull().default(''),
    categoryId: integer('category_id'),
    cover: text('cover', { length: 255 }),
    // 馆藏地与索书号：当前按复本聚合管理，逐册条码留给后续馆藏阶段
    location: text('location', { length: 100 }).notNull().default('主馆'),
    callNumber: text('call_number', { length: 50 }).notNull().default(''),
    // 逗号分隔的标签
    tags: text('tags', { length: 255 }).notNull().default(''),
    totalCopies: integer('total_copies').notNull().default(1),
    availableCopies: integer('available_copies').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    index('books_title_idx').on(t.title),
    uniqueIndex('books_isbn_idx').on(t.isbn),
    index('books_category_id_idx').on(t.categoryId),
  ],
);

export const borrows = sqliteTable(
  'borrows',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull(),
    bookId: integer('book_id')
      .notNull(),
    // 状态：borrowed / returned
    status: text('status', { length: 20 }).notNull().default('borrowed'),
    borrowedAt: createdAt(),
    dueDate: text('due_date').notNull(),
    returnedAt: nullableTime('returned_at'),
    remindedAt: nullableTime('reminded_at'),
    renewCount: integer('renew_count').notNull().default(0),
    fineCents: integer('fine_cents').notNull().default(0),
    fineSettledAt: nullableTime('fine_settled_at'),
  },
  (t) => [
    index('borrows_user_id_idx').on(t.userId),
    index('borrows_book_id_idx').on(t.bookId),
    index('borrows_status_idx').on(t.status),
  ],
);

export const reservations = sqliteTable(
  'reservations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull(),
    bookId: integer('book_id')
      .notNull(),
    // 状态：waiting / ready / borrowed / cancelled / expired
    status: text('status', { length: 20 }).notNull().default('waiting'),
    createdAt: createdAt(),
    readyAt: nullableTime('ready_at'),
    expiresAt: nullableTime('expires_at'),
    finishedAt: nullableTime('finished_at'),
  },
  (t) => [
    index('reservations_user_id_idx').on(t.userId),
    index('reservations_book_id_idx').on(t.bookId),
    index('reservations_status_idx').on(t.status),
  ],
);

export const reviews = sqliteTable(
  'reviews',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    bookId: integer('book_id')
      .notNull(),
    userId: integer('user_id')
      .notNull(),
    rating: integer('rating').notNull().default(0),
    content: text('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('reviews_book_id_idx').on(t.bookId), index('reviews_user_id_idx').on(t.userId)],
);

export const acquisitionRequests = sqliteTable(
  'acquisition_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull(),
    title: text('title', { length: 200 }).notNull(),
    author: text('author', { length: 100 }).notNull().default(''),
    isbn: text('isbn', { length: 20 }).notNull().default(''),
    publisher: text('publisher', { length: 100 }).notNull().default(''),
    reason: text('reason').notNull(),
    // 状态：pending / approved / purchased / rejected
    status: text('status', { length: 20 }).notNull().default('pending'),
    adminNote: text('admin_note').notNull().default(''),
    bookId: integer('book_id'),
    createdAt: createdAt(),
    handledAt: nullableTime('handled_at'),
    handledBy: integer('handled_by'),
  },
  (t) => [
    index('acquisition_requests_user_id_idx').on(t.userId),
    index('acquisition_requests_title_idx').on(t.title),
    index('acquisition_requests_status_idx').on(t.status),
  ],
);

export const messages = sqliteTable('messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title', { length: 200 }).notNull(),
  content: text('content').notNull(),
  // 为空表示全局消息，否则为指向该用户的个人消息（如催还通知）
  targetUserId: integer('target_user_id'),
  createdBy: integer('created_by'),
  createdAt: createdAt(),
});

export const messageReads = sqliteTable(
  'message_reads',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    messageId: integer('message_id')
      .notNull(),
    userId: integer('user_id')
      .notNull(),
    readAt: createdAt(),
  },
  (t) => [
    index('message_reads_message_id_idx').on(t.messageId),
    index('message_reads_user_id_idx').on(t.userId),
    uniqueIndex('uq_message_user').on(t.messageId, t.userId),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type BookRow = typeof books.$inferSelect;
export type BorrowRow = typeof borrows.$inferSelect;
export type ReservationRow = typeof reservations.$inferSelect;
export type ReviewRow = typeof reviews.$inferSelect;
export type AcquisitionRow = typeof acquisitionRequests.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type MessageReadRow = typeof messageReads.$inferSelect;
