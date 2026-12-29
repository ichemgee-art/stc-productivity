import { cairoDateKey } from './format.js'

const entityLabels = {
  submission: 'إنتاجية', project_progress: 'متابعة مشروع', project: 'مشروع',
  person: 'موظف', section: 'قطاع', attendance: 'حضور وغياب',
  system_state: 'إعدادات', project_alias: 'اسم بديل للمشروع',
  auth_session: 'جلسة المستخدم',
}
const actionLabels = {
  create: 'إضافة', update: 'تعديل', delete: 'حذف', review_status: 'مراجعة',
  update_note: 'تعديل ملاحظة', update_notes: 'تعديل ملاحظات', restore: 'استرجاع',
  sign_in: 'تسجيل دخول', sign_out: 'تسجيل خروج', promotion: 'ترقية',
  absence_type: 'تغيير الغياب', attendance_note: 'ملاحظة حضور',
  set_active_cycle: 'تغيير الدورة', merge: 'دمج',
}
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const field = (primary, fallback, ...keys) => {
  for (const item of [primary, fallback]) for (const key of keys) {
    if (item?.[key] !== undefined && item[key] !== null && item[key] !== '') return item[key]
  }
  return null
}
const numeric = (value) => value === null || value === '' || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value)
export const activityActorId = (row) => object(row.details?.actor_snapshot).user_id || row.user_id || null
const transactionKey = (row) => JSON.stringify([activityActorId(row), row.entity_id, row.occurred_at])

export function buildUserActivity(logs, users) {
  const accounts = new Map((users || []).map(user => [user.id, { ...user, archived: false }]))
  const noteByTransaction = new Map()
  const entryKeys = new Set((logs || []).filter(row=>row.entity_type==='submission' && row.action==='create' && activityActorId(row)).map(transactionKey))
  for (const row of logs || []) {
    const detail = object(row.details)
    if (row.entity_type === 'submission' && row.action === 'update_note' && entryKeys.has(transactionKey(row)) && detail.before === '' && typeof detail.after === 'string') {
      noteByTransaction.set(transactionKey(row), detail.after)
    }
  }
  const events = []
  let unassignedCreations = 0
  for (const row of logs || []) {
    const detail = object(row.details)
    const snapshot = object(detail.actor_snapshot)
    if (row.entity_type==='submission' && row.action==='update_note' && noteByTransaction.has(transactionKey(row))) continue
    const id = activityActorId(row)
    const isEntry = row.entity_type === 'submission' && row.action === 'create'
    if (!id) {
      if (isEntry) unassignedCreations++
      continue
    }
    if (!accounts.has(id)) accounts.set(id, {
      id, display_name: snapshot.display_name || 'حساب سابق أو غير معروف',
      email: snapshot.email || '', app_role: snapshot.app_role || null, archived: true,
    })
    const account = accounts.get(id)
    const actor = {
      id,
      display_name: snapshot.display_name || account.display_name || 'حساب غير معروف',
      email: snapshot.email || account.email || '',
      app_role: snapshot.app_role || account.app_role || null,
    }
    const category = row.entity_type === 'auth_session' ? 'session' :
      row.entity_type === 'submission' ? 'productivity' :
      row.entity_type === 'project_progress' ? 'progress' : 'other'
    const title = row.entity_type === 'auth_session'
      ? actionLabels[row.action] || 'جلسة المستخدم'
      : (actionLabels[row.action] || 'نشاط') + ' ' + (entityLabels[row.entity_type] || row.entity_type || '')
    const before = object(detail.before || detail.submission)
    const after = object(detail.after_full || detail.after)
    const source = row.action === 'delete' ? before : after
    const project = field(source, detail, 'project_name_snapshot', 'project_name', 'project')
    const section = field(source, detail, 'section_name_snapshot', 'section_name', 'section')
    const workDate = field(source, detail, 'work_date', 'report_date', 'date', 'effective_on')
    const meters = numeric(field(source, detail, 'meters'))
    const team = [
      ['المهندسون', field(source, detail, 'engineer_names_snapshot')],
      ['الفنيون', field(source, detail, 'technician_names_snapshot')],
      ['المساعدون', field(source, detail, 'assistant_names_snapshot')],
      ['العمال', field(source, detail, 'worker_names_snapshot')],
    ].filter(([, value]) => value)
    const note = isEntry
      ? noteByTransaction.get(transactionKey(row)) || field(source, detail, 'after_note', 'note') || ''
      : row.action === 'update_note' || row.action === 'attendance_note'
        ? typeof detail.after === 'string' ? detail.after : ''
        : field(source, detail, 'notes', 'note', 'after_note') || ''
    const display = field(source, detail, 'name', 'person_name', 'alias')
    events.push({
      id: row.id, actor, category, isEntry, action: row.action, entityType: row.entity_type,
      occurredAt: row.occurred_at, day: cairoDateKey(row.occurred_at),
      title, project, section, workDate, meters, team, note, display,
      price: numeric(field(source, detail, 'price_per_meter')),
      total: numeric(field(source, detail, 'total')),
      contractQuantity: numeric(field(source, detail, 'contract_quantity')),
      executedQuantity: numeric(field(source, detail, 'manual_executed_quantity', 'executed_quantity')),
      contractValue: numeric(field(source, detail, 'contract_value')),
      progressCategory: field(source, detail, 'project_category'),
      reviewStatus: field(source, detail, 'review_status'),
    })
  }
  events.sort((a,b) => new Date(b.occurredAt) - new Date(a.occurredAt) || Number(b.id) - Number(a.id))
  return { events, accounts: [...accounts.values()], unassignedCreations }
}

export function filterUserActivity(events, { account = '', category = '', from = '', to = '', search = '' } = {}) {
  const query = search.trim().toLocaleLowerCase()
  return events.filter(event => {
    if (account && event.actor.id !== account) return false
    if (category === 'entries' && !event.isEntry) return false
    if (category && category !== 'entries' && event.category !== category) return false
    if (from && (!event.day || event.day < from)) return false
    if (to && (!event.day || event.day > to)) return false
    return !query || [event.actor.display_name,event.actor.email,event.project,event.section,event.display,event.title,event.note,event.workDate,event.day,...event.team.map(([,value])=>value)].some(value => String(value || '').toLocaleLowerCase().includes(query))
  })
}
export function activityStats(events) {
  const entries = events.filter(event => event.isEntry)
  return {
    entries: entries.length,
    meters: entries.reduce((sum,event)=>sum+(event.meters ?? 0),0),
    missingMeters: entries.filter(event=>event.meters === null).length,
    days: new Set(entries.map(event=>event.day).filter(Boolean)).size,
    progress: events.filter(event=>event.category==='progress').length,
    logins: events.filter(event=>event.category==='session' && event.action==='sign_in').length,
    latest: events[0]?.occurredAt || null,
  }
}
