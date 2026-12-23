import type { Bindings } from '../types';

export interface AppConfig {
  appName: string;
  accessTokenMinutes: number;
  refreshTokenDays: number;
  loanDays: number;
  renewalDays: number;
  maxRenewals: number;
  holdDays: number;
  fineCentsPerDay: number;
  /** 按角色的同时在借上限 */
  maxActiveBorrows: Record<string, number>;
  maxAvatarBytes: number;
  maxCoverBytes: number;
  /** 统计分桶所用时区偏移（分钟），默认 +08:00 */
  statsTzOffsetMinutes: number;
  /** PBKDF2 迭代次数（仅在注册/改密时使用，校验按存储值） */
  passwordIterations: number;
}

function num(env: Bindings, key: keyof Bindings, fallback: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function getConfig(env: Bindings): AppConfig {
  return {
    appName: env.APP_NAME || '图书管理系统 API',
    accessTokenMinutes: num(env, 'ACCESS_TOKEN_EXPIRE_MINUTES', 30),
    refreshTokenDays: num(env, 'REFRESH_TOKEN_EXPIRE_DAYS', 7),
    loanDays: num(env, 'LOAN_DAYS', 14),
    renewalDays: num(env, 'RENEWAL_DAYS', 14),
    maxRenewals: num(env, 'MAX_RENEWALS', 1),
    holdDays: num(env, 'HOLD_DAYS', 3),
    fineCentsPerDay: num(env, 'FINE_CENTS_PER_DAY', 10),
    maxActiveBorrows: {
      admin: num(env, 'MAX_ACTIVE_BORROWS_ADMIN', 20),
      vip: num(env, 'MAX_ACTIVE_BORROWS_VIP', 10),
      user: num(env, 'MAX_ACTIVE_BORROWS_USER', 5),
    },
    maxAvatarBytes: num(env, 'MAX_AVATAR_BYTES', 100 * 1024),
    maxCoverBytes: num(env, 'MAX_COVER_BYTES', 2 * 1024 * 1024),
    statsTzOffsetMinutes: num(env, 'STATS_TZ_OFFSET_MINUTES', 480),
    passwordIterations: num(env, 'PASSWORD_ITERATIONS', 100_000),
  };
}

export function borrowLimit(cfg: AppConfig, role: string): number {
  return cfg.maxActiveBorrows[role] ?? cfg.maxActiveBorrows.user ?? 5;
}
