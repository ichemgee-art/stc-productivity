export const roleLabels = {
  admin: 'Admin',
  data_entry: 'User',
  viewer: 'Viewer',
  project_editor: 'Project Editor',
  engineer: 'مهندس',
  technician: 'فني',
  assistant: 'مساعد ممتاز',
  worker: 'عامل',
}

export const rolePlural = {
  engineer: 'المهندسين',
  technician: 'الفنيين',
  assistant: 'المساعدين',
  worker: 'العمال',
}

export const number = (value, maximumFractionDigits = 2) =>
  new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(Number(value || 0))

export const money = (value) => `${number(value)} ج.م`

const cairoCalendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
const cairoClock = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
const weekdays = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']

// Date-only business values must not shift with the browser timezone.
// Actual instants are always displayed in the company's Cairo timezone.
export function cairoDateKey(value) {
  if (!value) return ''
  const raw = typeof value === 'string' ? value : ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(raw + 'T00:00:00Z')
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10) !== raw ? '' : raw
  }
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) return ''
  const parts = Object.fromEntries(cairoCalendar.formatToParts(instant).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function weekdayName(value) {
  const key = cairoDateKey(value)
  return key ? weekdays[new Date(key + 'T00:00:00Z').getUTCDay()] : ''
}

export function date(value) {
  const key = cairoDateKey(value)
  if (!key) return '—'
  const [y,m,d] = key.split('-')
  return `${weekdayName(key)} ${d}/${m}/${y}`
}

export function dateTime(value) {
  const key = cairoDateKey(value)
  if (!key) return '—'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return date(key)
  return `${date(key)} · ${cairoClock.format(new Date(value))}`
}

export const today = () => {
  const d = new Date()
  const z = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
}

export const monthName = (monthKey) => {
  if (!monthKey) return '—'
  const [y, m] = monthKey.split('-').map(Number)
  return new Intl.DateTimeFormat('ar-EG', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1))
}
