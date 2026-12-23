export interface PageQuery {
  page: number;
  size: number;
  offset: number;
}

type Query = Record<string, string | undefined>;

export function parseQuery(url: string): Query {
  const q: Query = {};
  for (const [k, v] of new URL(url).searchParams) q[k] = v;
  return q;
}

export function parsePage(q: Query, defaultSize: number): PageQuery {
  const page = Math.max(1, Math.floor(Number(q.page) || 1));
  const rawSize = Number(q.size);
  const size = Math.min(100, Math.max(1, Number.isFinite(rawSize) && rawSize >= 1 ? Math.floor(rawSize) : defaultSize));
  return { page, size, offset: (page - 1) * size };
}

export function paginate<T>(items: T[], total: number, p: PageQuery) {
  return { items, total, page: p.page, size: p.size };
}
