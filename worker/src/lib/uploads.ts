import type { Context } from 'hono';
import { badRequest } from './errors';
import type { AppEnv, Bindings } from '../types';

/** 允许的图片类型 → 文件扩展名（与原 Python 实现一致） */
const EXT_BY_TYPE: Record<string, string> = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

export interface UploadedImage {
  bytes: ArrayBuffer;
  /** 浏览器上报的 MIME 类型，写入 R2 对象元数据 */
  contentType: string;
  /** R2 对象键，形如 covers/book_12_1734940000000.jpg */
  key: string;
  /** 对外访问 URL，形如 /uploads/covers/book_12_....jpg */
  url: string;
}

export function uploadLimitLabel(maxBytes: number): string {
  return maxBytes >= 1024 * 1024 ? `${maxBytes / (1024 * 1024)}M` : `${Math.round(maxBytes / 1024)}K`;
}

/**
 * 读取 multipart/form-data 中的 file 字段并做类型/大小校验。
 * 原实现按扩展名 + MIME 双重判断，这里依赖浏览器上报的 MIME（Workers 的 File 对象）。
 */
export async function readImageUpload(
  c: Context<AppEnv>,
  kind: 'avatars' | 'covers',
  ownerId: number,
  maxBytes: number,
  label: '头像' | '封面',
): Promise<UploadedImage> {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw badRequest(`请上传${label}文件`);
  }
  const entry: unknown = form.get('file');
  if (!(entry instanceof File)) throw badRequest('缺少文件字段 file');
  const file = entry;
  const contentType = (file.type || '').toLowerCase();
  const ext = EXT_BY_TYPE[contentType];
  if (!ext) throw badRequest(`${label}仅支持 webp、png、jpeg 格式`);
  if (file.size <= 0) throw badRequest(`${label}文件为空`);
  if (file.size > maxBytes) throw badRequest(`${label}大小不能超过 ${uploadLimitLabel(maxBytes)}`);
  const bytes = await file.arrayBuffer();
  const prefix = kind === 'avatars' ? 'user' : 'book';
  const key = `${kind}/${prefix}_${ownerId}_${Date.now()}.${ext}`;
  return { bytes, contentType, key, url: `/uploads/${key}` };
}

/** 删除 R2 中已被替换/不再引用的对象；非上传路径直接忽略 */
export async function deleteStoredObject(env: Bindings, url: string | null | undefined): Promise<void> {
  if (!url || !url.startsWith('/uploads/')) return;
  await env.BUCKET.delete(url.slice('/uploads/'.length));
}

/** 上传路径 → R2 键（用于 GET /uploads/*） */
export function uploadKeyFromPath(path: string): string | null {
  const key = path.replace(/^\/uploads\//, '');
  return /^(covers|avatars)\/[\w.-]+$/.test(key) ? key : null;
}
