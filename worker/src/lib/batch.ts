import type { BatchItem } from 'drizzle-orm/batch';
import type { Db } from '../types';

/** drizzle 的 batch 要求非空元组；业务层按条件动态拼接的语句数组在这里统一收口 */
export function batch(db: Db, stmts: BatchItem<'sqlite'>[]) {
  return db.batch(stmts as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
}
