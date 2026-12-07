import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clock3, History, LogIn, LogOut, RotateCcw, Search, ShieldCheck, UserRound } from 'lucide-react'
import { appService } from '../services/appService'
import { useSessionState } from '../lib/sessionCache'
import { useFeedback } from '../context/FeedbackContext'
import { smartIncludes } from '../lib/smartSearch'
import { date, money, number, roleLabels } from '../lib/format'
import EmptyState from '../components/EmptyState'

const actionLabels = {
  create: 'إضافة',
  update: 'تعديل',
  delete: 'حذف',
  review_status: 'تغيير المراجعة',
  update_note: 'تعديل ملاحظة',
  update_notes: 'تعديل ملاحظة قديم',
  restore: 'استرجاع',
  promotion: 'ترقية موظف',
  absence_type: 'تغيير الغياب',
  attendance_note: 'ملاحظة حضور',
  set_active_cycle: 'تغيير الدورة الحالية',
  sign_in: 'تسجيل دخول',
  sign_out: 'تسجيل خروج',
}

const entityLabels = {
  submission: 'عملية إنتاجية',
  person: 'شخص',
  project: 'مشروع',
  section: 'قطاع',
  attendance: 'حضور وغياب',
  system_state: 'إعدادات النظام',
  auth_session: 'جلسة المستخدم',
}

const fieldDefs = [
  ['work_date', 'التاريخ', (v) => date(v)],
  ['project_name_snapshot', 'المشروع'],
  ['section_name_snapshot', 'القطاع'],
  ['engineer_names_snapshot', 'المهندسين'],
  ['technician_names_snapshot', 'الفنيين'],
  ['assistant_names_snapshot', 'المساعدين'],
  ['worker_names_snapshot', 'العمال'],
  ['meters', 'الأمتار', (v) => number(v)],
  ['price_per_meter', 'سعر المتر', (v) => money(v)],
  ['total', 'الإجمالي', (v) => money(v)],
  ['review_status', 'المراجعة', (v) => v === 'reviewed' ? 'تمت المراجعة' : 'لم تتم'],
  ['name', 'الاسم'],
  ['role', 'الدور', (v) => roleLabels[v] || v || '—'],
  ['price_per_meter', 'السعر', (v) => money(v)],
  ['active', 'الحالة', (v) => v ? 'نشط' : 'معطل'],
]

const fmtTime = (value) => {
  if (!value) return '—'
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      dateStyle: 'medium',
      timeStyle: 'medium',
      timeZone: 'Africa/Cairo',
    }).format(new Date(value))
  } catch {
    return value
  }
}

const cairoDay = { format(value) {
  const parts = new Intl.DateTimeFormat('en-CA', {year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Africa/Cairo'}).formatToParts(value)
  const part = (type) => parts.find(p => p.type === type)?.value || ''
  return [part('year'), part('month'), part('day')].join('-')
} }

const normalize = (value) => value == null ? '' : String(value)

function readValue(obj, key) {
  if (!obj) return ''
  if (key === 'project_name_snapshot') return obj.project_name_snapshot ?? obj.project ?? ''
  if (key === 'section_name_snapshot') return obj.section_name_snapshot ?? obj.section ?? ''
  return obj[key] ?? ''
}

function changeRows(row) {
  const details = row.details || {}

  if (row.action === 'review_status' && 'before' in details && 'after' in details) {
    return [{
      label: 'حالة المراجعة',
      before: details.before === 'reviewed' ? 'تمت المراجعة' : 'لم تتم',
      after: details.after === 'reviewed' ? 'تمت المراجعة' : 'لم تتم',
    }]
  }

  if (row.action === 'update_note' && 'before' in details && 'after' in details) {
    return [{ label: 'الملاحظة', before: details.before || '—', after: details.after || '—' }]
  }

  if (row.action === 'absence_type' && 'before' in details && 'after' in details) {
    const label = (value) => value === 'excused' ? 'غياب بإذن' : value === 'unexcused' ? 'غياب بدون إذن' : 'غير محدد'
    return [{ label: 'نوع الغياب', before: label(details.before), after: label(details.after) }]
  }

  if (row.action === 'attendance_note' && 'before' in details && 'after' in details) {
    return [{ label: 'ملاحظة الحضور', before: details.before || '—', after: details.after || '—' }]
  }

  if (row.action === 'set_active_cycle' && 'before' in details && 'after' in details) {
    return [{ label: 'الدورة الحالية', before: details.before || '—', after: details.after || '—' }]
  }

  const before = details.before || null
  const after = details.after_full || details.after || null
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return []

  const seen = new Set()
  const result = []
  for (const [key, label, formatter] of fieldDefs) {
    if (seen.has(key)) continue
    seen.add(key)
    const b = readValue(before, key)
    const a = readValue(after, key)
    if (normalize(b) === normalize(a)) continue
    result.push({
      label,
      before: formatter ? formatter(b) : (b || '—'),
      after: formatter ? formatter(a) : (a || '—'),
    })
  }
  return result
}

function eventSummary(row) {
  const d = row.details || {}
  const source = d.after_full || d.after || d.submission || d.before || d
  if (row.action === 'promotion') return `${d.after?.name || d.before?.name || 'ترقية موظف'} · ${roleLabels[d.before?.role] || '—'} ← ${roleLabels[d.after?.role] || '—'} · السريان من ${date(d.effective_on)} (${d.affected_operations ?? 0} عملية)`
  if (row.action === 'restore') return `استرجاع التعديل رقم #${d.original_audit_id || '—'}`
  if (row.entity_type === 'auth_session') {
    if (row.action === 'sign_in') return 'دخل إلى النظام'
    if (row.action === 'sign_out') return 'خرج من النظام'
    return 'جلسة المستخدم'
  }
  if (row.entity_type === 'submission') {
    const project = source?.project_name_snapshot || source?.project || d.project || 'عملية إنتاجية'
    const workDate = source?.work_date || d.work_date
    return `${project}${workDate ? ` · ${date(workDate)}` : ''}`
  }
  if (row.entity_type === 'person') return source?.name || 'تعديل شخص'
  if (row.entity_type === 'project') return source?.name || 'تعديل مشروع'
  if (row.entity_type === 'section') return source?.name || 'تعديل قطاع'
  if (row.entity_type === 'attendance') return `${d.person_name || 'حضور وغياب'}${d.date ? ` · ${date(d.date)}` : ''}`
  if (row.entity_type === 'system_state') return 'إعدادات الدورة الحالية'
  return row.entity_id || '—'
}


function snapshots(row) {
  const d = row.details || {}
  if (row.action === 'create') return { before: null, after: d.after_full || d.after || d, beforePeople: [], afterPeople: d.after_people }
  if (row.action === 'delete') return { before: d.submission || d.before, after: null, beforePeople: d.people ?? d.before_people, afterPeople: [] }
  if (row.action === 'update') return { before: d.before, after: d.after_full || d.after, beforePeople: d.before_people, afterPeople: d.after_people }
  return null
}

function cents(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return null
  return Math.round(Number(value) * 100)
}

function financialChanges(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || [...before,...after].some(x => !x?.person_id)) return null
  const index = (items) => {
    const map = new Map()
    for (const item of items) {
      if (!item?.person_id) continue
      const prev = map.get(item.person_id)
      const amount = cents(item.share_amount)
      map.set(item.person_id, {
        amount: amount === null || (prev && prev.amount === null) ? null : (prev?.amount ?? 0) + amount,
        roles: [...new Set([...(prev?.roles || []), item.role].filter(Boolean))],
        name: item.person_name || item.name || prev?.name || '',
      })
    }
    return map
  }
  const b = index(before), a = index(after)
  return [...new Set([...b.keys(), ...a.keys()])].map((id) => {
    const old = b.get(id), next = a.get(id)
    const oldAmount = old ? old.amount : 0
    const newAmount = next ? next.amount : 0
    return { id, old, next, before: oldAmount, after: newAmount, delta: oldAmount === null || newAmount === null ? null : newAmount - oldAmount }
  })
}

function snapshotContext(rows) {
  const contexts = new Map(), latest = new Map()
  for (const row of [...rows].sort((a,b) => Number(a.id) - Number(b.id))) {
    if (row.entity_type !== 'submission') continue
    const s = snapshots(row)
    if (s) {
      contexts.set(row.id, { source: s.after || s.before, people: s.after ? s.afterPeople : s.beforePeople, related: false })
      if (s.after) latest.set(row.entity_id, { source: s.after, people: s.afterPeople })
      else latest.delete(row.entity_id)
    } else if (row.action === 'restore') {
      latest.delete(row.entity_id)
    } else if (latest.has(row.entity_id)) {
      contexts.set(row.id, { ...latest.get(row.entity_id), related: true })
    }
    if (!contexts.get(row.id)?.source && row.current_submission_context) {
      contexts.set(row.id, { source: row.current_submission_context, people: row.current_submission_context.submission_people, current: true })
    }
  }
  return contexts
}

const amountText = (v) => v === null ? 'غير مسجل' : money(v / 100)
const signedAmount = (v) => v === null ? 'غير مسجل' : (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v) / 100)
const deltaClass = (v) => v > 0 ? 'audit-positive' : v < 0 ? 'audit-negative' : ''

function FinancialDetails({ entries, names }) {
  if (!entries) return <p className="audit-detail-note">لا تتوفر لقطة الأشخاص قبل وبعد كاملة لهذا الحدث؛ لا يمكن تحديد فروق المستحقات بدقة.</p>
  const changed = entries.filter((x) => !x.old || !x.next || x.delta === null || x.delta !== 0 || x.old.roles.join(',') !== x.next.roles.join(','))
  const known = entries.filter((x) => x.delta !== null)
  const unknown = known.length !== entries.length
  const plus = known.reduce((sum,x) => sum + Math.max(0,x.delta),0)
  const minus = known.reduce((sum,x) => sum + Math.min(0,x.delta),0)
  return (
    <div className="audit-financial-details">
      <h4>تأثير العملية على مستحقات الأشخاص</h4>
      <div className="audit-financial-summary">
        <span>الزيادات <b className="audit-positive">{signedAmount(plus)}</b></span>
        <span>التخفيضات <b className="audit-negative">{signedAmount(minus)}</b></span>
        <span>الصافي {unknown ? 'المعلوم' : ''} <b className={deltaClass(plus+minus)}>{signedAmount(plus+minus)}</b></span>
      </div>
      {unknown && <p className="audit-detail-note">بعض القيم غير مسجلة؛ الإجماليات تشمل الفروق المعروفة فقط.</p>}
      {!changed.length && <p className="audit-detail-note">لا يوجد تغيير في المستحقات أو الأشخاص المسجلين.</p>}
      {!!entries.length && (
        <div className="audit-table-scroll">
          <table className="audit-detail-table">
            <thead><tr><th>الشخص / الدور</th><th>قبل</th><th>بعد</th><th>الفرق</th></tr></thead>
            <tbody>{entries.map((x) => <tr key={x.id}>
              <td><strong>{x.next?.name || x.old?.name || names.get(x.id) || 'شخص غير معروف'}</strong>
                <small>{x.old && x.next && x.old.roles.join(',') !== x.next.roles.join(',') ? x.old.roles.map(r=>roleLabels[r]||r).join('، ') + ' ← ' + x.next.roles.map(r=>roleLabels[r]||r).join('، ') : (x.next || x.old).roles.map((r) => roleLabels[r] || r).join('، ')}{!x.old ? ' · أُضيف' : !x.next ? ' · أُزيل' : ''}</small>
              </td>
              <td>{x.old ? amountText(x.before) : 'غير مشارك (0)'}</td>
              <td>{x.next ? amountText(x.after) : 'غير مشارك (0)'}</td>
              <td className={deltaClass(x.delta)}><b>{signedAmount(x.delta)}</b></td>
            </tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="audit-detail-note">الفروق تخص مستحقات هذه العملية وقت الحدث، وليست مبالغ تم صرفها. الأسماء غير المحفوظة في اللقطة تُقرأ من دليل الأشخاص الحالي.</p>
    </div>
  )
}

function SubmissionDetails({ row, context, names, changes }) {
  const d = row.details || {}, s = snapshots(row), source = context?.source
  const operationFields = [
    ['work_date','تاريخ الإنتاجية',date], ['project_name_snapshot','المشروع'], ['section_name_snapshot','القطاع'],
    ['meters','الأمتار',number], ['price_per_meter','سعر المتر',money], ['total','إجمالي العملية',money],
    ['engineer_names_snapshot','المهندسون'], ['technician_names_snapshot','الفنيون'],
    ['assistant_names_snapshot','المساعدون'], ['worker_names_snapshot','العمال'],
    ['review_status','المراجعة',(v) => v === 'reviewed' ? 'تمت المراجعة' : v === 'not_reviewed' ? 'لم تتم المراجعة' : v],
  ]
  const get = (obj,key) => obj?.[key] ?? (key === 'project_name_snapshot' ? obj?.project : key === 'section_name_snapshot' ? obj?.section : undefined)
  const format = (v,fmt) => v === undefined || v === null ? 'غير مسجل' : v === '' ? 'فارغ' : fmt ? fmt(v) : String(v)
  const fields = s ? operationFields.filter(([key]) => {
    const b = get(s.before,key), a = get(s.after,key)
    return row.action === 'update' ? b !== undefined && a !== undefined && normalize(b) !== normalize(a) : b !== undefined || a !== undefined
  }).map(([key,label,fmt]) => ({
    label, before: row.action === 'create' ? 'غير موجود' : format(get(s.before,key),fmt),
    after: row.action === 'delete' ? 'محذوف' : format(get(s.after,key),fmt),
  })) : changes
  if (s && row.action === "update" && d.before_note != null && d.after_note != null && d.before_note !== d.after_note) fields.push({label:"الملاحظة",before:d.before_note || "فارغ",after:d.after_note || "فارغ"})
  const entries = s ? financialChanges(s.beforePeople,s.afterPeople) : null
  const note = row.action === 'delete' ? d.note : d.after_note
  return <div className="audit-operation-details">
    <div className="audit-operation-context">
      <span>المشروع <b>{get(source,'project_name_snapshot') || 'غير مسجل'}</b></span>
      <span>القطاع <b>{get(source,'section_name_snapshot') || 'غير مسجل'}</b></span>
      <span>تاريخ الإنتاجية <b>{source?.work_date ? date(source.work_date) : 'غير مسجل'}</b></span>
    </div>
    {d.promotion_id && <p className="audit-detail-note">إعادة توزيع بسبب ترقية موظف · تاريخ السريان {date(d.effective_on)} · ترقية رقم #{d.promotion_id}</p>}
    {context?.related && <p className="audit-detail-note">بيانات تعريف العملية من آخر لقطة سابقة متاحة في السجل.</p>}
    {context?.current && <p className="audit-detail-note">بيانات تعريف العملية من سجلها الحالي لعدم توفر لقطة تاريخية؛ لا تثبت المشاركين وقت التعديل.</p>}
    {row.action === 'update' && <p className="audit-detail-note">{fields.length ? 'تم تعديل البيانات الموضحة أدناه.' : 'لا توجد فروق في الحقول المعروفة.'} {entries?.some(x => !x.old || !x.next) ? 'تغيرت قائمة الأشخاص المشاركين.' : ''}</p>}
    {!!fields.length && <div className="audit-table-scroll"><table className="audit-detail-table">
      <thead><tr><th>البيان</th><th>قبل</th><th>بعد</th></tr></thead>
      <tbody>{fields.map((item) => <tr key={item.label}><td><strong>{item.label}</strong></td><td>{String(item.before)}</td><td>{String(item.after)}</td></tr>)}</tbody>
    </table></div>}
    {s && <FinancialDetails entries={entries} names={names}/>}
    {s && note !== undefined && note !== null && note !== '' && <div className="audit-note-text"><strong>الملاحظة {row.action === 'delete' ? 'قبل الحذف' : 'بعد الحدث'}:</strong> {note}</div>}
    {!s && ['review_status','update_note','update_notes'].includes(row.action) && <p className="audit-detail-note">هذا الحدث يخص المراجعة أو الملاحظة؛ لا يتضمن تعديلًا ماليًا مسجلًا.</p>}
    {!s && !fields.length && <p className="audit-detail-note">لا توجد تفاصيل قبل وبعد محفوظة لهذا الحدث.</p>}
  </div>
}

function hasNewerBlockingEvent(row, rows) {
  const relevant = row.action === 'update'
    ? new Set(['update', 'delete', 'restore'])
    : row.action === 'review_status'
      ? new Set(['review_status', 'delete', 'restore'])
      : row.action === 'update_note'
        ? new Set(['update_note', 'delete', 'restore'])
        : new Set()

  if (!relevant.size) return false
  return rows.some((other) =>
    Number(other.id) > Number(row.id)
    && other.entity_type === row.entity_type
    && other.entity_id === row.entity_id
    && relevant.has(other.action)
  )
}

function canRestore(row, restoredIds, rows) {
  if (restoredIds.has(String(row.id))) return false
  if (row.entity_type !== 'submission' || row.details?.promotion_id != null) return false
  if (hasNewerBlockingEvent(row, rows)) return false
  const d = row.details || {}
  if (row.action === 'update') return Boolean(d.before)
  if (row.action === 'delete') return Boolean(d.submission)
  if (row.action === 'review_status') return Object.prototype.hasOwnProperty.call(d, 'before')
  if (row.action === 'update_note') return Object.prototype.hasOwnProperty.call(d, 'before')
  return false
}

export default function AuditPage() {
  const feedback = useFeedback()
  const queryClient = useQueryClient()
  const [queryText, setQueryText] = useSessionState('page:audit:query', '')
  const [action, setAction] = useSessionState('page:audit:action', '')
  const [entity, setEntity] = useSessionState('page:audit:entity', '')
  const [actor, setActor] = useSessionState('page:audit:actor', '')
  const [fromDate, setFromDate] = useSessionState('page:audit:from', '')
  const [toDate, setToDate] = useSessionState('page:audit:to', '')
  const [person, setPerson] = useSessionState('page:audit:person', '')
  const [financialOnly, setFinancialOnly] = useSessionState('page:audit:financial', false)
  const [visibleCount, setVisibleCount] = useState(40)

  const query = useQuery({
    queryKey: ['audit-log'],
    queryFn: () => appService.auditEntries(),
  })

  const referencesQuery = useQuery({ queryKey: ['audit-people-reference'], queryFn: () => appService.references(), staleTime: 60000 })
  const names = useMemo(() => new Map((referencesQuery.data?.people || []).map(p => [p.id,p.name])), [referencesQuery.data])

  const restoreMutation = useMutation({
    mutationFn: appService.restoreAuditEvent,
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      await queryClient.refetchQueries({ type: 'active' })
      feedback.success('تم الاسترجاع', 'تمت إعادة البيانات السابقة وتسجيل عملية الاسترجاع في السجل.')
    },
    onError: (err) => feedback.error('تعذر الاسترجاع', err.message || 'حدث خطأ غير متوقع'),
  })

  const rows = query.data || []
  const contexts = useMemo(() => snapshotContext(rows), [rows])
  const restoredIds = useMemo(() => new Set(
    rows
      .filter((row) => row.action === 'restore' && row.details?.original_audit_id != null)
      .map((row) => String(row.details.original_audit_id)),
  ), [rows])

  const actors = useMemo(() => [...new Map(rows.map((row) => [row.user_id, {
    id: row.user_id,
    name: row.actor_name || 'System',
  }])).values()].filter((item) => item.id), [rows])

  const filtered = useMemo(() => rows.filter((row) => {
    if (action && row.action !== action) return false
    if (entity && row.entity_type !== entity) return false
    if (actor && row.user_id !== actor) return false
    const day = cairoDay.format(new Date(row.occurred_at))
    if (fromDate && day < fromDate || toDate && day > toDate) return false
    const s = row.entity_type === 'submission' ? snapshots(row) : null
    const context = contexts.get(row.id)
    const participants = [...(Array.isArray(s?.beforePeople) ? s.beforePeople : []), ...(Array.isArray(s?.afterPeople) ? s.afterPeople : []), ...(Array.isArray(context?.people) ? context.people : [])]
    if (person && !participants.some(p => p.person_id === person)) return false
    if (financialOnly && (!s || !financialChanges(s.beforePeople,s.afterPeople)?.some(x => x.delta !== null && x.delta !== 0))) return false
    if (!smartIncludes(queryText, row.actor_name, actionLabels[row.action], entityLabels[row.entity_type], eventSummary(row), JSON.stringify(row.details || {}), JSON.stringify(context?.source || {}), participants.map(p => names.get(p.person_id)))) return false
    return true
  }), [rows, action, entity, actor, queryText, fromDate, toDate, person, financialOnly, contexts, names])

  const restore = async (row) => {
    const accepted = await feedback.confirm({
      title: 'استرجاع هذا التعديل؟',
      message: 'سيتم إعادة الحالة السابقة للبيانات، وسيتم تسجيل الاسترجاع كحدث جديد داخل سجل التعديلات.',
      details: `#${row.id} · ${actionLabels[row.action] || row.action} · ${eventSummary(row)}`,
      confirmLabel: 'استرجاع',
      cancelLabel: 'رجوع',
      tone: 'primary',
    })
    if (!accepted) return
    await restoreMutation.mutateAsync(row.id)
  }

  if (query.isLoading) return <div className="page-loader">جاري تحميل سجل التعديلات...</div>
  if (query.isError) return <div className="page-error">{query.error.message}</div>

  return (
    <div className="page-stack">
      <section className="management-hero audit-hero">
        <div>
          <span className="eyebrow">AUDIT TRAIL</span>
          <h2>سجل التعديلات</h2>
          <p>تتبع كامل لما تم تغييره، من نفذه، والقيم قبل وبعد. الاسترجاع متاح فقط للأحداث الآمنة والقابلة للعكس.</p>
        </div>
        <div className="audit-hero__icon"><ShieldCheck size={30} /></div>
      </section>

      <section className="panel">
        <div className="filters-bar audit-filters">
          <div className="input-with-icon grow"><Search size={16} /><input value={queryText} onChange={(e) => setQueryText(e.target.value)} placeholder="ابحث في المستخدم، المشروع، الإجراء أو تفاصيل التعديل..." /></div>
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">كل الإجراءات</option>
            {[...new Set(rows.map((row) => row.action))].map((item) => <option key={item} value={item}>{actionLabels[item] || item}</option>)}
          </select>
          <select value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="">كل أنواع البيانات</option>
            {[...new Set(rows.map((row) => row.entity_type))].map((item) => <option key={item} value={item}>{entityLabels[item] || item}</option>)}
          </select>
          <select value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">كل المستخدمين</option>
            {actors.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <select aria-label="الشخص المتأثر" value={person} onChange={e => setPerson(e.target.value)}>
            <option value="">كل الأشخاص المتأثرين</option>
            {[...names].sort((a,b)=>a[1].localeCompare(b[1],'ar')).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <label className="audit-filter-date">من <input type="date" value={fromDate} onChange={e=>setFromDate(e.target.value)}/></label>
          <label className="audit-filter-date">إلى <input type="date" value={toDate} onChange={e=>setToDate(e.target.value)}/></label>
          <label className="audit-filter-financial"><input type="checkbox" checked={financialOnly} onChange={e=>setFinancialOnly(e.target.checked)}/> التغييرات المالية فقط</label>
          <span className="audit-count">{filtered.length} حدث</span>
        </div>

        <div className="audit-list">
          {filtered.slice(0, visibleCount).map((row) => {
            const changes = changeRows(row)
            const restored = restoredIds.has(String(row.id))
            const reversible = canRestore(row, restoredIds, rows)
            const EventIcon = row.action === 'sign_in' ? LogIn : row.action === 'sign_out' ? LogOut : History
            return (
              <article className={`audit-event ${row.action === 'restore' ? 'is-restore' : ''}`} key={row.id}>
                <div className="audit-event__rail">
                  <span className={`audit-action-dot action-${row.action}`}><EventIcon size={15} /></span>
                </div>

                <div className="audit-event__body">
                  <div className="audit-event__top">
                    <div>
                      <div className="audit-event__title">
                        <span className={`audit-action-badge action-${row.action}`}>{actionLabels[row.action] || row.action}</span>
                        <strong>{entityLabels[row.entity_type] || row.entity_type}</strong>
                        <span>#{row.id}</span>
                      </div>
                      <p>{eventSummary(row)}</p>
                    </div>
                    <div className="audit-event__meta">
                      <span><UserRound size={14} /> {row.actor_name || 'System'}{row.actor_role ? ` · ${roleLabels[row.actor_role] || row.actor_role}` : ''}</span>
                      <span><Clock3 size={14} /> {fmtTime(row.occurred_at)} · القاهرة</span>
                    </div>
                  </div>

                  {row.entity_type === 'submission' ? <SubmissionDetails row={row} context={contexts.get(row.id)} names={names} changes={changes} /> : changes.length ? (
                    <div className="audit-diff-grid">
                      {changes.map((item) => (
                        <div className="audit-diff" key={item.label}>
                          <strong>{item.label}</strong>
                          <div><span className="before">{String(item.before)}</span><span className="audit-arrow">←</span><span className="after">{String(item.after)}</span></div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="audit-summary-box">{eventSummary(row)}</div>
                  )}

                  <div className="audit-event__footer">
                    {restored ? <span className="status-pill neutral">تم استرجاعه</span> : null}
                    {reversible ? (
                      <button className="btn btn-ghost btn-sm audit-restore-btn" disabled={restoreMutation.isPending} onClick={() => restore(row)}>
                        <RotateCcw size={14} /> استرجاع الحالة السابقة
                      </button>
                    ) : <span className="audit-readonly-note">سجل للعرض فقط</span>}
                  </div>
                </div>
              </article>
            )
          })}
          {filtered.length > visibleCount && <button className="btn btn-ghost" type="button" onClick={()=>setVisibleCount(v=>v+40)}>عرض 40 حدثًا إضافيًا ({Math.min(visibleCount,filtered.length)} من {filtered.length})</button>}
          {!filtered.length ? <EmptyState title="لا توجد أحداث مطابقة للفلاتر" /> : null}
        </div>
      </section>
    </div>
  )
}
