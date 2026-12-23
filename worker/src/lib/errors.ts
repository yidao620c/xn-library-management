export interface Issue {
  loc: string;
  msg: string;
}

/** 业务异常：由 app.onError 统一转为 `{ detail }` JSON，保持与原 FastAPI 契约一致 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly detail: string | Issue[],
  ) {
    super(typeof detail === 'string' ? detail : '请求参数校验失败');
    this.name = 'ApiError';
  }
}

export const badRequest = (detail: string) => new ApiError(400, detail);
export const unauthorized = (detail = '登录已失效，请重新登录') => new ApiError(401, detail);
export const forbidden = (detail = '需要管理员权限') => new ApiError(403, detail);
export const notFound = (detail: string) => new ApiError(404, detail);
export const conflict = (detail: string) => new ApiError(409, detail);
