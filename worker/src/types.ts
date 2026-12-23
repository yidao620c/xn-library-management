import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { UserRow } from './db/schema';

/// <reference types="@cloudflare/workers-types" />

export interface Bindings {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  JWT_SECRET: string;
  APP_NAME: string;
  ACCESS_TOKEN_EXPIRE_MINUTES: string;
  REFRESH_TOKEN_EXPIRE_DAYS: string;
  LOAN_DAYS: string;
  RENEWAL_DAYS: string;
  MAX_RENEWALS: string;
  HOLD_DAYS: string;
  FINE_CENTS_PER_DAY: string;
  MAX_ACTIVE_BORROWS_USER: string;
  MAX_ACTIVE_BORROWS_VIP: string;
  MAX_ACTIVE_BORROWS_ADMIN: string;
  MAX_AVATAR_BYTES: string;
  MAX_COVER_BYTES: string;
  STATS_TZ_OFFSET_MINUTES: string;
  PASSWORD_ITERATIONS: string;
}

export interface AppVariables {
  user: UserRow;
}

export type AppEnv = { Bindings: Bindings; Variables: AppVariables };
export type Db = DrizzleD1Database<Record<string, never>>;
