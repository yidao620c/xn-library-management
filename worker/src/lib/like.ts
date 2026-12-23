import { and, sql, type Column, type SQL, type SQLWrapper } from 'drizzle-orm';

export function escapeLike(keyword: string): string {
  return keyword.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** 关键字模糊匹配（大小写不敏感，转义 % _ \） */
export function contains(col: Column, keyword: string): SQL {
  return sql`lower(${col}) LIKE ${`%${escapeLike(keyword)}%`} ESCAPE '\\'`;
}

/** 把若干可选条件合并为 AND；全部为空时返回 undefined（不过滤） */
export function whereAll(...conds: (SQLWrapper | undefined)[]): SQL | undefined {
  const list = conds.filter((x): x is SQLWrapper => x !== undefined);
  if (list.length === 0) return undefined;
  if (list.length === 1) return sql`${list[0]}`;
  return and(...list)!;
}

export const trimmedQuery = (v: string | undefined): string | undefined => {
  const t = v?.trim();
  return t ? t : undefined;
};
