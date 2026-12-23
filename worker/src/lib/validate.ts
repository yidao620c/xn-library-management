import { zValidator } from '@hono/zod-validator';
import * as z from 'zod';
import { ApiError, type Issue } from './errors';

// 使用 zod 内置中文错误文案，保持接口返回信息为中文
z.config(z.locales.zhCN());

export { z };

export function formatZodError(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): Issue[] {
  return error.issues.map((i) => ({ loc: i.path.map(String).join('.') || 'body', msg: i.message }));
}

/** 校验 JSON 请求体；失败抛出 422，detail 为 [{loc,msg}]（与原 FastAPI 契约一致） */
export function validateJson<S extends z.ZodType>(schema: S) {
  return zValidator('json', schema, (result) => {
    if (!result.success) throw new ApiError(422, formatZodError(result.error));
  });
}

/** 校验路径参数（如 /books/:id）；失败同样抛出 422 */
export function validateParam<S extends z.ZodType>(schema: S) {
  return zValidator('param', schema, (result) => {
    if (!result.success) throw new ApiError(422, formatZodError(result.error));
  });
}

/** 把查询参数解析为正整数；缺省返回 undefined，非法值返回 null */
export function intQuery(v: string | undefined): number | undefined | null {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export const idParam = z.coerce.number().int().positive();
