import { sign, verify } from 'hono/jwt';

export type TokenType = 'access' | 'refresh';

/** 与原 python-jose 载荷保持一致：sub / type / iat / exp（HS256） */
export async function signToken(
  userId: number,
  type: TokenType,
  expiresInSeconds: number,
  secret: string,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign({ sub: String(userId), type, iat: now, exp: now + expiresInSeconds }, secret, 'HS256');
}

/** 校验成功返回用户 id；类型不符、过期、签名错误均返回 null */
export async function verifyToken(
  token: string,
  expectedType: TokenType,
  secret: string,
): Promise<number | null> {
  try {
    const payload = await verify(token, secret, 'HS256');
    if (payload.type !== expectedType) return null;
    const id = Number(payload.sub);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}
