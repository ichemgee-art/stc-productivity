// Shared validation for form and service boundaries. The database remains the
// authority for permissions, uniqueness, referential integrity and concurrency.
export const DB_AMOUNT_MAX = 999_999_999_999.99
export const TEAM_ROLES = ['engineer', 'technician', 'assistant', 'worker']
export const ACCOUNT_ROLES = ['admin', 'data_entry', 'viewer', 'project_editor']
export const PROGRESS_CATEGORIES = ['completed_handed_over', 'nearing_completion', 'phased_client_request', 'active', 'contracting']
export const REVIEW_FIELDS = {
  review_yahya_date: 'تاريخ مراجعة م. يحيى',
  review_marina_date: 'تاريخ مراجعة م. مارينا',
  review_abdelrahman_date: 'تاريخ مراجعة م. عبدالرحمن',
}
export const ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024
export const ATTACHMENT_MAX_COUNT = 5

export function checkedText(value, label, { required = false, min = 0, max = Infinity } = {}) {
  if (value == null && !required) return ''
  if (typeof value !== 'string') throw new Error(label + ' غير صالح')
  const clean = value.trim()
  const length = Array.from(clean).length
  if (!length && required) throw new Error(label + ' مطلوب')
  if (length && length < min) throw new Error(label + ' يجب ألا يقل عن ' + min + ' أحرف')
  if (length > max) throw new Error(label + ' يتجاوز الحد الأقصى (' + max + ' حرف)')
  if (clean.includes('\u0000')) throw new Error(label + ' يحتوي على محارف غير صالحة')
  return clean
}

export function checkedDate(value, label, { required = true, latest = '', existing = '' } = {}) {
  if (value == null || value === '') {
    if (required) throw new Error(label + ' مطلوب')
    return ''
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) throw new Error(label + ' غير صالح')
  const date = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error(label + ' غير صالح')
  if (latest && value > latest && value !== existing) throw new Error(label + ' لا يمكن أن يكون في المستقبل')
  return value
}

export function checkedAmount(value, label, { optional = false, max = DB_AMOUNT_MAX, cents = true } = {}) {
  if (value == null || (typeof value === 'string' && !value.trim())) {
    if (optional) return null
    throw new Error(label + ' مطلوب')
  }
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(value.trim()))) throw new Error(label + ' يجب أن يكون رقمًا صالحًا')
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) throw new Error(label + ' يجب أن يكون رقمًا غير سالب')
  if (n > max) throw new Error(label + ' أكبر من الحد المسموح')
  if (cents && Math.round(n * 100) / 100 !== n) throw new Error(label + ' يقبل منزلتين عشريتين كحد أقصى')
  return n
}

export function checkedChoice(value, allowed, label) {
  if (!allowed.includes(value)) throw new Error(label + ' غير صالح')
  return value
}

export function checkedId(value, label, { optional = false } = {}) {
  if ((value == null || value === '') && optional) return value
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new Error(label + ' غير صالح')
  return value
}

export function checkedTeam(team) {
  if (!team || typeof team !== 'object') throw new Error('بيانات فريق العمل غير صالحة')
  const seen = new Set()
  TEAM_ROLES.forEach(role => {
    if (!Array.isArray(team[role])) throw new Error('قائمة أفراد الفريق غير صالحة')
    team[role].forEach(id => {
      checkedId(id, 'معرف عضو الفريق')
      if (seen.has(id.toLowerCase())) throw new Error('لا يمكن اختيار نفس الشخص أكثر من مرة في العملية')
      seen.add(id.toLowerCase())
    })
  })
  return team
}

export function checkProductivity(form, team, latest = '') {
  checkedDate(form.work_date, 'تاريخ العملية', { latest })
  checkedText(form.project, 'اسم المشروع', { required: true, max: 200 })
  checkedText(form.section, 'القطاع', { required: true, max: 120 })
  checkedAmount(form.meters, 'عدد الأمتار')
  checkedText(form.note, 'الملاحظة', { max: 2000 })
  checkedTeam(team)
}

export function checkSubmissionPayload(payload) {
  checkProductivity({
    work_date: payload.p_work_date,
    project: payload.p_project_name,
    section: payload.p_section_name,
    meters: payload.p_meters,
    note: payload.p_note,
  }, Object.fromEntries(TEAM_ROLES.map(role => [role, payload['p_' + role + '_ids']])))
}

export function checkProgressIdentity(form, mode, allowUnnamed = false) {
  checkedChoice(mode, ['linked', 'manual'], 'مصدر البيانات')
  if (mode === 'linked') {
    checkedId(form.project_id, 'المشروع المرتبط')
    checkedText(form.project_name, 'اسم المشروع', { max: 200 })
  }
  else checkedText(form.project_name, 'اسم المشروع', { required: !allowUnnamed, max: 200 })
  checkedText(form.location, 'الموقع', { max: 300 })
  checkedChoice(form.project_category, PROGRESS_CATEGORIES, 'حالة المشروع')
}

export function checkProgressNumbers(form, mode) {
  checkedAmount(form.contract_quantity, 'كميات التعاقد', { optional: true })
  // These two database columns are unrestricted numeric, unlike the metered
  // quantity columns. Do not reject an older imported value merely for scale.
  checkedAmount(form.original_contract_quantity, 'كمية التعاقد الأصلية', { optional: true, max: Number.MAX_SAFE_INTEGER, cents: false })
  checkedAmount(form.contract_value, 'قيمة العقد', { optional: true, max: Number.MAX_SAFE_INTEGER, cents: false })
  if (mode === 'linked') checkedAmount(form.historical_before_system, 'كمية ما قبل النظام', { optional: true })
  else checkedAmount(form.manual_executed_quantity, 'الكميات المنفذة', { optional: true })
}

export function checkProgressDetails(form, { latest = '', initial = {} } = {}) {
  for (const [key, label] of Object.entries(REVIEW_FIELDS)) checkedDate(form[key], label, { required: false, latest, existing: initial?.[key] })
  checkedText(form.financial_status, 'الموقف المالي')
  checkedText(form.contract_type, 'نوع التعاقد')
  checkedText(form.responsible_team, 'فريق العمل')
  checkedText(form.notes, 'الملاحظات')
}

export function checkedAttachment(file) {
  if (!file || typeof file.name !== 'string' || !Number.isFinite(file.size) || !Number.isInteger(file.size)) throw new Error('الملف غير صالح')
  checkedText(file.name, 'اسم الملف', { required: true, max: 255 })
  if (file.size <= 0) throw new Error('الملف فارغ: ' + file.name)
  if (file.size > ATTACHMENT_MAX_BYTES) throw new Error('الملف أكبر من 15MB: ' + file.name)
  return file
}

export function checkAttachments(files, existingCount = 0) {
  if (!Array.isArray(files) || !Number.isInteger(existingCount) || existingCount < 0) throw new Error('قائمة المرفقات غير صالحة')
  if (existingCount + files.length > ATTACHMENT_MAX_COUNT) throw new Error('الحد الأقصى 5 مرفقات لكل متابعة مشروع')
  files.forEach(checkedAttachment)
}

export function checkedEmail(value) {
  const email = checkedText(value, 'البريد الإلكتروني', { required: true, max: 254 })
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('اكتب بريدًا إلكترونيًا صحيحًا')
  return email.toLowerCase()
}

export function checkedPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || !value.trim() || value.includes('\u0000')) throw new Error('كلمة المرور يجب ألا تقل عن 8 أحرف وأن تكون صالحة')
  return value
}

// Session storage is disposable. Recover valid portions of older drafts and
// reject values of the wrong shape before they reach components.
export function restoreCachedValue(value, fallback) {
  if (fallback == null) return value
  if (Array.isArray(fallback)) return Array.isArray(value) ? value : fallback
  if (typeof fallback === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback
    const restored = { ...value }
    for (const [key, defaultValue] of Object.entries(fallback)) {
      restored[key] = Object.hasOwn(value, key) ? restoreCachedValue(value[key], defaultValue) : defaultValue
    }
    return restored
  }
  if (typeof fallback === 'string' && typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === typeof fallback ? value : fallback
}
