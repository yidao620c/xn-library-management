export function fmtDate(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function fmtDateTime(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${fmtDate(value)} ${hh}:${mm}`
}

export const BORROW_STATUS_TEXT: Record<string, string> = {
  borrowed: '借阅中',
  returned: '已归还',
}

export const RESERVATION_STATUS_TEXT: Record<string, string> = {
  waiting: '排队中',
  ready: '可取书',
  borrowed: '已借出',
  cancelled: '已取消',
  expired: '保留期已过',
}

export const ACQUISITION_STATUS_TEXT: Record<string, string> = {
  pending: '待处理',
  approved: '已采纳',
  purchased: '已购入',
  rejected: '不予采购',
}

export function fmtMoneyFromCents(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`
}

export const ROLE_TEXT: Record<string, string> = {
  admin: '管理员',
  user: '普通读者',
  vip: '高额度读者',
}
