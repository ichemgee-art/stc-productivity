import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Building2, Calculator, Check, CheckCircle2, Clock, Database, FileImage, FileSpreadsheet, FileText, Handshake, Layers, Link2, Paperclip, PenLine, Save, Trash2, UploadCloud, X } from 'lucide-react'

import { date, weekdayName } from '../lib/format'
import { useAuth } from '../context/AuthContext'
import { PROJECT_PROGRESS_CATEGORIES, progressRequest } from '../lib/projectProgress'
import { clearSessionCache, useSessionState } from '../lib/sessionCache'
import { appService } from '../services/appService'

const categoryIcons = {
  completed_handed_over: CheckCircle2,
  nearing_completion: Clock,
  phased_client_request: Layers,
  active: Activity,
  contracting: Handshake,
}

const emptyForm = {
  report_date: '',
  review_yahya_date: '',
  review_marina_date: '',
  review_abdelrahman_date: '',
  project_id: '',
  project_name: '',
  location: '',
  project_category: '',
  contract_quantity: '',
  original_contract_quantity: '',
  contract_value: '',
  historical_before_system: '',
  manual_executed_quantity: '',
  financial_status: '',
  contract_type: '',
  responsible_team: '',
  notes: '',
}

const toInput = (value) => value == null ? '' : String(value)

const MAX_ATTACHMENTS = 5
const MAX_ATTACHMENT_SIZE = 15 * 1024 * 1024
const attachmentKind = (mimeType, fileName = '') => {
  const name = String(fileName || '').toLowerCase()
  if (mimeType === 'application/pdf' || name.endsWith('.pdf')) return 'PDF'
  if (mimeType?.startsWith('image/')) return 'صورة'
  if (mimeType === 'application/vnd.ms-excel' || mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || /\.xlsx?$/.test(name)) return 'Excel'
  if (mimeType === 'application/msword' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || /\.docx?$/.test(name)) return 'Word'
  return 'ملف'
}

const fileSize = (bytes) => {
  const value = Number(bytes || 0)
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024)).toLocaleString('en-US')} KB`
  return `${(value / (1024 * 1024)).toLocaleString('en-US', { maximumFractionDigits: 1 })} MB`
}

export default function ProjectProgressForm({
  references,
  projectMetersMap,
  initial,
  onSubmit,
  submitting,
  onCancel,
}) {
  const { permissions } = useAuth()
  const requestRef = useRef(null)
  const busyRef = useRef(false)
  const draftEnabled = !initial
  const [saveAlias, setSaveAlias] = useSessionState('draft:project-progress:save-alias', false, { enabled: draftEnabled })
  const [saved, setSaved] = useState(false)
  const originalName = initial?.original_project_name || initial?.project_name_snapshot || initial?.project || ''
  const businessToday = references?.businessToday || ''
  const initialLinked = Boolean(initial?.project_id)
  const [projectMode, setProjectMode] = useSessionState(
    'draft:project-progress:mode',
    initial ? (initialLinked ? 'linked' : 'manual') : 'linked',
    { enabled: draftEnabled },
  )
  const [form, setForm] = useSessionState('draft:project-progress:form', () => ({
    ...emptyForm,
    report_date: initial?.report_date || businessToday,
    review_yahya_date: initial?.review_yahya_date || '',
    review_marina_date: initial?.review_marina_date || '',
    review_abdelrahman_date: initial?.review_abdelrahman_date || '',
    project_id: initial?.project_id || '',
    project_name: initial?.project || initial?.project_name_snapshot || '',
    location: initial?.location || '',
    project_category: initial?.project_category || '',
    contract_quantity: toInput(initial?.contract_quantity),
    original_contract_quantity: toInput(initial?.original_contract_quantity),
    contract_value: toInput(initial?.contract_value),
    historical_before_system: toInput(initial?.historical_before_system),
    manual_executed_quantity: toInput(initial?.manual_executed_quantity ?? initial?.executed_quantity),
    financial_status: initial?.financial_status || '',
    contract_type: initial?.contract_type || '',
    responsible_team: initial?.responsible_team || '',
    notes: initial?.notes || '',
  }), { enabled: draftEnabled })
  const [error, setError] = useState('')
  const [existingAttachments, setExistingAttachments] = useState([])
  const [newFiles, setNewFiles] = useState([])
  const [removeAttachmentIds, setRemoveAttachmentIds] = useState([])
  const [attachmentsLoading, setAttachmentsLoading] = useState(false)
  const [attachmentDragActive, setAttachmentDragActive] = useState(false)
  const [currentStep, setCurrentStep] = useState(1)
  const [detailTab, setDetailTab] = useState('details')

  useEffect(() => {
    let active = true
    if (!initial?.id) {
      setExistingAttachments([])
      setRemoveAttachmentIds([])
      return () => { active = false }
    }

    setAttachmentsLoading(true)
    appService.projectProgressAttachments(initial.id)
      .then((rows) => {
        if (active) setExistingAttachments(rows || [])
      })
      .catch((err) => {
        if (active) setError(err.message || 'تعذر تحميل مرفقات المشروع')
      })
      .finally(() => {
        if (active) setAttachmentsLoading(false)
      })

    return () => { active = false }
  }, [initial?.id])

  useEffect(() => {
    if (!saved) return undefined
    const timer = window.setTimeout(() => setSaved(false), 3200)
    return () => window.clearTimeout(timer)
  }, [saved])

  const projects = useMemo(
    () => (references?.projects || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    [references?.projects],
  )

  const selectedProject = projects.find((project) => project.id === form.project_id)
  const productivityMeters = projectMode === 'linked' && form.project_id
    ? Number(projectMetersMap?.[form.project_id] || 0)
    : 0
  const beforeSystem = Number(form.historical_before_system || 0)
  const manualExecuted = Number(form.manual_executed_quantity || 0)
  const contractQuantity = Number(form.contract_quantity || 0)
  const executedQuantity = projectMode === 'linked' ? beforeSystem + productivityMeters : manualExecuted
  const executionPercent = contractQuantity > 0 ? (executedQuantity / contractQuantity) * 100 : null
  const progressToneClass = executionPercent == null || executionPercent <= 0
    ? 'progress-tone-empty'
    : executionPercent > 100
      ? 'progress-tone-over'
      : executionPercent >= 100
        ? 'progress-tone-complete'
        : executionPercent >= 75
          ? 'progress-tone-near'
          : executionPercent >= 50
            ? 'progress-tone-mid'
            : executionPercent >= 25
              ? 'progress-tone-early'
              : 'progress-tone-start'
  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }))

  const visibleExistingAttachments = existingAttachments.filter((row) => !removeAttachmentIds.includes(row.id))
  const attachmentCount = visibleExistingAttachments.length + newFiles.length

  const categoryLabel = PROJECT_PROGRESS_CATEGORIES.find((item) => item.value === form.project_category)?.label || 'غير محددة'
  const projectDisplayName = projectMode === 'linked'
    ? (selectedProject?.name || 'لم يتم اختيار مشروع')
    : (form.project_name.trim() || 'مشروع جديد')

  const addAttachmentFiles = (files) => {
    const incoming = Array.from(files || [])
    if (!incoming.length) return

    const oversized = incoming.find((file) => file.size > MAX_ATTACHMENT_SIZE)
    if (oversized) return setError(`الملف ${oversized.name} أكبر من 15MB`)

    if (attachmentCount + incoming.length > MAX_ATTACHMENTS) {
      return setError(`متاح ${Math.max(0, MAX_ATTACHMENTS - attachmentCount)} مرفق فقط — الحد الأقصى 5 مرفقات لكل متابعة مشروع`)
    }

    setError('')
    setNewFiles((current) => [...current, ...incoming])
  }

  const onFilesSelected = (event) => {
    addAttachmentFiles(event.target.files)
    event.target.value = ''
  }

  const onAttachmentDragOver = (event) => {
    event.preventDefault()
    if (attachmentCount < MAX_ATTACHMENTS) setAttachmentDragActive(true)
  }

  const onAttachmentDragLeave = (event) => {
    event.preventDefault()
    setAttachmentDragActive(false)
  }

  const onAttachmentDrop = (event) => {
    event.preventDefault()
    setAttachmentDragActive(false)
    if (attachmentCount >= MAX_ATTACHMENTS) return
    addAttachmentFiles(event.dataTransfer.files)
  }

  const markAttachmentForRemoval = (id) => {
    if (!permissions.canDeleteProjectProgress) return
    setRemoveAttachmentIds((current) => current.includes(id) ? current : [...current, id])
  }

  const moveToStep = (targetStep) => {
    setError('')

    if (targetStep > currentStep && currentStep === 1) {
      if (!form.report_date) return setError('اختار تاريخ المتابعة قبل ما تكمل')
      if (projectMode === 'linked' && !form.project_id) return setError('اختار المشروع من قائمة المشاريع قبل ما تكمل')
      if (projectMode === 'manual' && !form.project_name.trim() && !(initial?.source === 'excel_import' && initial?.legacy_excel_row)) {
        return setError('اكتب اسم المشروع الجديد قبل ما تكمل')
      }
      if (!form.project_category) return setError('اختار حالة المشروع قبل ما تكمل')
    }

    if (targetStep > currentStep && currentStep === 2) {
      if (form.contract_quantity !== '' && Number(form.contract_quantity) < 0) return setError('كميات التعاقد لا يمكن أن تكون سالبة')
      if (form.original_contract_quantity !== '' && Number(form.original_contract_quantity) < 0) return setError('كمية التعاقد الأصلية لا يمكن أن تكون سالبة')
      if (form.contract_value !== '' && Number(form.contract_value) < 0) return setError('قيمة العقد لا يمكن أن تكون سالبة')
      if (projectMode === 'linked' && Number(form.historical_before_system || 0) < 0) return setError('منفذ قبل السيستم لا يمكن أن يكون سالبًا')
      if (projectMode === 'manual' && Number(form.manual_executed_quantity || 0) < 0) return setError('الكميات المنفذة لا يمكن أن تكون سالبة')
    }

    setCurrentStep(Math.max(1, Math.min(3, targetStep)))
    window.requestAnimationFrame(() => {
      document.querySelector('.progress-wizard-intro')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const submit = async (event) => {
    event.preventDefault()
    if (submitting || busyRef.current) return
    setError('')

    if (!form.report_date) return setError('اختار تاريخ المتابعة')
    for (const key of ['report_date', 'review_yahya_date', 'review_marina_date', 'review_abdelrahman_date']) {
      if (businessToday && form[key] > businessToday && form[key] !== initial?.[key]) return setError('لا يمكن تسجيل تاريخ متابعة أو مراجعة في المستقبل')
    }
    if (projectMode === 'linked' && !form.project_id) return setError('اختار المشروع من قائمة المشاريع')
    if (projectMode === 'manual' && !form.project_name.trim() && !(initial?.source === 'excel_import' && initial?.legacy_excel_row)) return setError('اكتب اسم المشروع الجديد')
    if (!form.project_category) return setError('اختار حالة المشروع من التصنيفات المتاحة')
    if (form.contract_quantity !== '' && Number(form.contract_quantity) < 0) return setError('كميات التعاقد + البنود المحملة على القطاعات لا يمكن أن تكون سالبة')
    if (form.original_contract_quantity !== '' && Number(form.original_contract_quantity) < 0) return setError('كمية التعاقد الأصلية لا يمكن أن تكون سالبة')
    if (form.contract_value !== '' && Number(form.contract_value) < 0) return setError('قيمة العقد لا يمكن أن تكون سالبة')
    if (projectMode === 'linked' && Number(form.historical_before_system || 0) < 0) return setError('كميات ما قبل النظام لا يمكن أن تكون سالبة')
    if (projectMode === 'manual' && Number(form.manual_executed_quantity || 0) < 0) return setError('الكميات المنفذة لا يمكن أن تكون سالبة')

    const payload = {
      expected_updated_at: initial?.updated_at || null,
      save_alias: saveAlias && permissions.isAdmin && projectMode === 'linked',
      alias_name: originalName || form.project_name.trim(),
      id: initial?.id || null,
      report_date: form.report_date,
      review_yahya_date: form.review_yahya_date || '',
      review_marina_date: form.review_marina_date || '',
      review_abdelrahman_date: form.review_abdelrahman_date || '',
      project_id: projectMode === 'linked' ? form.project_id : '',
      project_name: projectMode === 'manual' ? form.project_name.trim() : initial?.original_project_name || (initial?.source === 'excel_import' ? originalName : '') || selectedProject?.name || '',
      location: form.location.trim(),
      project_category: form.project_category,
      contract_quantity: form.contract_quantity === '' ? null : Number(form.contract_quantity),
      original_contract_quantity: form.original_contract_quantity === '' ? null : Number(form.original_contract_quantity),
      contract_value: form.contract_value === '' ? null : Number(form.contract_value),
      historical_before_system: projectMode === 'linked' ? Number(form.historical_before_system || 0) : 0,
      manual_executed_quantity: projectMode === 'manual' ? Number(form.manual_executed_quantity || 0) : null,
      execution_mode: projectMode,
      financial_status: form.financial_status.trim(),
      contract_type: form.contract_type.trim(),
      responsible_team: form.responsible_team.trim(),
      notes: form.notes.trim(),
    }
    requestRef.current = progressRequest(requestRef.current, payload)
    busyRef.current = true
    try {
      await onSubmit({
        payload: { ...payload, request_id: requestRef.current.id },
        newFiles,
        removeAttachmentIds,
      })
      setNewFiles([])
      setRemoveAttachmentIds([])
      if (draftEnabled) {
        clearSessionCache('draft:project-progress:save-alias')
        clearSessionCache('draft:project-progress:mode')
        clearSessionCache('draft:project-progress:form')
      }
      setSaved(true)
    } catch (err) {
      setError(err.message || 'تعذر حفظ المتابعة')
    } finally {
      busyRef.current = false
    }
  }

  return (
    <form className="progress-entry-form" onSubmit={submit} aria-busy={submitting}>
      <div className="progress-wizard-intro">
        <div className="progress-wizard-intro__copy">
          <span>تسجيل متابعة مشروع</span>
          <strong>{initial ? 'تعديل بيانات المتابعة' : 'سجل المتابعة خطوة بخطوة'}</strong>
          <small>3 خطوات قصيرة بدل فورم طويل — وكل الحسابات تفضل زي ما هي.</small>
        </div>
        <div className="progress-wizard-steps" aria-label="خطوات تسجيل متابعة المشروع">
          {[
            [1, 'المشروع'],
            [2, 'التنفيذ والعقد'],
            [3, 'التفاصيل والمرفقات'],
          ].map(([step, label]) => (
            <button
              key={step}
              type="button"
              className={currentStep === step ? 'is-active' : currentStep > step ? 'is-done' : ''}
              onClick={() => step <= currentStep ? moveToStep(step) : null}
              disabled={step > currentStep}
              aria-current={currentStep === step ? 'step' : undefined}
            >
              <span>{currentStep > step ? <Check size={14} /> : step}</span>
              <strong>{label}</strong>
            </button>
          ))}
        </div>
      </div>

      {error ? <div className="inline-error progress-form-error" role="alert">{error}</div> : null}
      {!initial && saved ? (
        <div className="progress-save-success progress-save-success--toast" role="status" aria-live="polite">
          <span className="progress-save-success__icon"><CheckCircle2 size={23} /></span>
          <div>
            <strong>تم تسجيل المتابعة بنجاح</strong>
            <span>{projectDisplayName} · البيانات اتحفظت وظهرت في متابعة المشاريع.</span>
          </div>
        </div>
      ) : null}

            <div className="progress-wizard-workspace">
        <main className="progress-wizard-main">
          {currentStep === 1 ? (
<section className="progress-form-card">
        <div className="progress-form-heading">
          <div>
            <span>01</span>
            <h3>بيانات المتابعة</h3>
          </div>
          <p>حدد المشروع والتاريخ والحالة الأساسية.</p>
        </div>

        <div className="progress-form-grid">
          <label className="field">
            <span>تاريخ المتابعة <b className="progress-required">*</b></span>
            <input required type="date" max={businessToday || undefined} value={form.report_date} onChange={(e) => setField('report_date', e.target.value)} />
            {form.report_date && <small className="date-day-hint">{weekdayName(form.report_date)}</small>}
          </label>

          <div className="progress-mode-field progress-field-wide">
            <div className="progress-field-label">
              <span>مصدر المشروع</span>
            </div>
            <div className="progress-mode-selector" role="group" aria-label="مصدر المشروع">
              <button
                className={projectMode === 'linked' ? 'is-active' : ''}
                type="button"
                aria-pressed={projectMode === 'linked'}
                onClick={() => setProjectMode('linked')}
              >
                <span className="progress-mode-icon"><Database size={19} /></span>
                <span><strong>مشروع موجود</strong><small>مرتبط بالإنتاجية تلقائيًا</small></span>
              </button>
              <button
                className={projectMode === 'manual' ? 'is-active' : ''}
                type="button"
                aria-pressed={projectMode === 'manual'}
                onClick={() => {
                  setProjectMode('manual')
                  setField('project_id', '')
                }}
              >
                <span className="progress-mode-icon"><PenLine size={19} /></span>
                <span><strong>مشروع جديد</strong><small>إدخال يدوي</small></span>
              </button>
            </div>
          </div>

          {projectMode === 'linked' ? (
            <label className="field progress-field-wide">
              <span>المشروع <b className="progress-required">*</b></span>
              <select required value={form.project_id} onChange={(e) => setField('project_id', e.target.value)}>
                <option value="">اختار المشروع...</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
              <small className="progress-field-hint">بعد اختيار المشروع، كميات الإنتاجية الخاصة به هتدخل تلقائيًا في الحساب.</small>
            </label>
          ) : (
            <label className="field progress-field-wide">
              <span>اسم المشروع <b className="progress-required">*</b></span>
              <input required={!(initial?.source === 'excel_import' && initial?.legacy_excel_row)} value={form.project_name} onChange={(e) => setField('project_name', e.target.value)} placeholder="اكتب اسم المشروع كما تريد ظهوره في الجدول" maxLength={200} />
            </label>
          )}

          {projectMode === 'linked' && permissions.isAdmin && (originalName || form.project_name.trim()) ? (
            <label className="field progress-field-wide"><span><input type="checkbox" checked={saveAlias} onChange={(e) => setSaveAlias(e.target.checked)} /> ربط هذا الاسم بمشروع موجود وحفظ الربط للمستقبل</span><small>{originalName || form.project_name} — سيظل الاسم الأصلي محفوظًا. لا يتم نقل الكميات اليدوية إلى ما قبل النظام تلقائيًا.</small></label>
          ) : null}

          {projectMode === 'linked' && selectedProject ? (
            <div className="progress-selected-project progress-field-wide">
              <span className="progress-selected-project__icon"><Building2 size={20} /></span>
              <div>
                <small>المشروع المختار</small>
                <strong>{selectedProject.name}</strong>
                <span>إنتاجية مسجلة حاليًا: <b>{productivityMeters.toLocaleString('en-US', { maximumFractionDigits: 2 })} م</b></span>
              </div>
              <em>مرتبط تلقائيًا</em>
            </div>
          ) : null}

          <label className="field progress-field-wide">
            <span>الموقع</span>
            <input value={form.location} onChange={(e) => setField('location', e.target.value)} placeholder="مثال: العاصمة الإدارية، التجمع، العلمين..." maxLength={300} />
            <small className="progress-field-hint">اكتب موقع المشروع بشكل مختصر وواضح عشان البحث في الجدول يبقى أسهل.</small>
          </label>

          <div className="progress-project-category progress-field-wide">
            <div className="progress-field-label">
              <span>حالة المشروع <b className="progress-required">*</b></span>
              <small>اختار التصنيف الحالي للمشروع. تقدر تغيّره بعد كده من زر تعديل.</small>
            </div>
            <div className="progress-category-selector" role="radiogroup" aria-label="حالة المشروع">
              {PROJECT_PROGRESS_CATEGORIES.map((item) => {
                const Icon = categoryIcons[item.value]
                const active = form.project_category === item.value
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? `is-active status-${item.value}` : `status-${item.value}`}
                    onClick={() => setField('project_category', active ? '' : item.value)}
                  >
                    <span className="progress-category-selector__icon"><Icon size={19} /></span>
                    <span><strong>{item.label}</strong></span>
                    {active ? <span className="progress-category-selector__selected" aria-hidden="true"><Check size={14} /></span> : null}
                  </button>
                )
              })}
            </div>
            {initial && !initial.project_category ? <div className="progress-category-legacy-note">المشروع ده قديم ولسه غير مصنف — اختار حالة قبل حفظ التعديل.</div> : null}
          </div>
        </div>
      </section>
          ) : null}

          {currentStep === 2 ? (
<section className="progress-form-card">
        <div className="progress-form-heading">
          <div>
            <span>02</span>
            <h3>الموقف التنفيذي</h3>
          </div>
          <p>أدخل أرقام العقد فقط — التنفيذ والنسبة بيتحسبوا تلقائيًا.</p>
        </div>

        <div className="progress-execution-grid">
          <label className="field">
            <span>كميات التعاقد + البنود المحملة على القطاعات</span>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={form.contract_quantity} onChange={(e) => setField('contract_quantity', e.target.value)} placeholder="مثال: 1250" />
            <small className="progress-field-hint">دي الكمية الأساسية اللي عليها حساب نسبة التنفيذ — نفس لوجيك كميات العقد السابق.</small>
          </label>

          <label className="field">
            <span>كمية التعاقد الأصلية</span>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={form.original_contract_quantity} onChange={(e) => setField('original_contract_quantity', e.target.value)} placeholder="مثال: 1000" />
            <small className="progress-field-hint">رقم مرجعي فقط ولا يدخل في أي حسابات.</small>
          </label>

          <label className="field progress-contract-value-field">
            <span>قيمة العقد</span>
            <div className="progress-money-input">
              <input type="number" min="0" step="0.01" inputMode="decimal" value={form.contract_value} onChange={(e) => setField('contract_value', e.target.value)} placeholder="مثال: 1250000" />
              <b>ج.م</b>
            </div>
            <small className="progress-field-hint">قيمة مرجعية للعقد بالجنيه المصري ولا تدخل في حسابات التنفيذ.</small>
          </label>

          {projectMode === 'linked' ? (
            <>
              <div className="progress-readonly-metric">
                <span><Database size={15} /> من الإنتاجية</span>
                <strong>{productivityMeters.toLocaleString('en-US', { maximumFractionDigits: 2 })} م</strong>
                <small>يتحدث تلقائيًا من كل إنتاجية المشروع.</small>
              </div>
              <label className="field">
                <span>منفذ قبل السيستم</span>
                <input type="number" min="0" step="0.01" value={form.historical_before_system} onChange={(e) => setField('historical_before_system', e.target.value)} placeholder="0.00" />
                <small className="progress-field-hint">اكتب فقط الكميات القديمة غير الموجودة في الإنتاجية.</small>
              </label>
            </>
          ) : (
            <label className="field progress-field-wide">
              <span>الكميات المنفذة</span>
              <input type="number" min="0" step="0.01" value={form.manual_executed_quantity} onChange={(e) => setField('manual_executed_quantity', e.target.value)} placeholder="0.00" />
              <small className="progress-field-hint">مشروع غير مربوط بالإنتاجية، لذلك الكمية هنا يدوية.</small>
            </label>
          )}

          <div className="progress-calculated-card">
            <span><Calculator size={16} /> إجمالي الكميات المنفذة</span>
            <strong>{executedQuantity.toLocaleString('en-US', { maximumFractionDigits: 2 })} م</strong>
          </div>
          <div className="progress-calculated-card">
            <span>نسبة التنفيذ</span>
            <strong>{executionPercent == null ? '—' : `${executionPercent.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`}</strong>
          </div>
        </div>
      </section>
          ) : null}

          {currentStep === 3 ? (
<section className="progress-form-card progress-form-card--details">
        <div className="progress-form-heading">
          <div>
            <span>03</span>
            <h3>التفاصيل والمرفقات</h3>
          </div>
          <p>كمّل فقط البيانات اللي محتاجها قبل الحفظ.</p>
        </div>

        <div className="progress-detail-tabs" role="tablist" aria-label="تفاصيل متابعة المشروع">
          <button type="button" className={detailTab === 'details' ? 'is-active' : ''} onClick={() => setDetailTab('details')} role="tab" aria-selected={detailTab === 'details'}>بيانات المتابعة</button>
          <button type="button" className={detailTab === 'reviews' ? 'is-active' : ''} onClick={() => setDetailTab('reviews')} role="tab" aria-selected={detailTab === 'reviews'}>المراجعات</button>
          <button type="button" className={detailTab === 'attachments' ? 'is-active' : ''} onClick={() => setDetailTab('attachments')} role="tab" aria-selected={detailTab === 'attachments'}>المرفقات <span>{attachmentCount}/{MAX_ATTACHMENTS}</span></button>
        </div>

        {detailTab === 'details' ? (
          <div className="progress-form-grid progress-detail-panel">
            <label className="field progress-field-wide">
              <span>الموقف المالي</span>
              <textarea rows={3} value={form.financial_status} onChange={(e) => setField('financial_status', e.target.value)} placeholder="مثال: مستخلص 3 — 125,000 EGP — Approved بنسبة 70%" />
            </label>
            <label className="field">
              <span>نوع التعاقد</span>
              <input value={form.contract_type} onChange={(e) => setField('contract_type', e.target.value)} placeholder="توريد وتركيب / مقاولة / مطالبة" />
            </label>
            <label className="field">
              <span>الطاقم المسؤول</span>
              <input value={form.responsible_team} onChange={(e) => setField('responsible_team', e.target.value)} placeholder="م. أحمد + فريق التركيب" />
            </label>
            <label className="field progress-field-wide">
              <span>ملاحظات</span>
              <textarea rows={4} value={form.notes} onChange={(e) => setField('notes', e.target.value)} placeholder="أي نقطة مهمة للمتابعة القادمة..." />
            </label>
          </div>
        ) : null}

        {detailTab === 'reviews' ? (
          <div className="progress-review-list-form progress-detail-panel">
            <label><span><strong>م. يحيي حسين</strong><small>آخر مراجعة</small></span><input type="date" value={form.review_yahya_date} onChange={(e) => setField('review_yahya_date', e.target.value)} />{form.review_yahya_date && <small className="date-day-hint">{weekdayName(form.review_yahya_date)}</small>}</label>
            <label><span><strong>م. مارينا سامي</strong><small>آخر مراجعة</small></span><input type="date" value={form.review_marina_date} onChange={(e) => setField('review_marina_date', e.target.value)} />{form.review_marina_date && <small className="date-day-hint">{weekdayName(form.review_marina_date)}</small>}</label>
            <label><span><strong>م. عبدالرحمن حسين</strong><small>آخر مراجعة</small></span><input type="date" value={form.review_abdelrahman_date} onChange={(e) => setField('review_abdelrahman_date', e.target.value)} />{form.review_abdelrahman_date && <small className="date-day-hint">{weekdayName(form.review_abdelrahman_date)}</small>}</label>
          </div>
        ) : null}

        {detailTab === 'attachments' ? (
          <div className="progress-attachments-box progress-detail-panel">
            <div className="progress-attachments-counter">
              <div><Paperclip size={17} /><span><strong>{attachmentCount}</strong> من {MAX_ATTACHMENTS} مرفقات</span></div>
              <small>PDF · Excel · Word · صور · أي ملف حتى 15MB</small>
            </div>

            <label
              className={[
                'progress-upload-zone',
                attachmentCount >= MAX_ATTACHMENTS ? 'is-disabled' : '',
                attachmentDragActive ? 'is-dragging' : '',
              ].filter(Boolean).join(' ')}
              onDragOver={onAttachmentDragOver}
              onDragEnter={onAttachmentDragOver}
              onDragLeave={onAttachmentDragLeave}
              onDrop={onAttachmentDrop}
            >
              <UploadCloud size={24} />
              <strong>{attachmentCount >= MAX_ATTACHMENTS ? 'وصلت للحد الأقصى' : attachmentDragActive ? 'سيب الملفات هنا' : 'اسحب الملفات هنا أو اضغط للاختيار'}</strong>
              <small>{attachmentCount < MAX_ATTACHMENTS ? `متاح ${MAX_ATTACHMENTS - attachmentCount} مرفق` : '5 / 5'}</small>
              <input type="file" multiple disabled={attachmentCount >= MAX_ATTACHMENTS} onChange={onFilesSelected} />
            </label>

            {attachmentsLoading ? <div className="progress-attachments-loading">جاري تحميل المرفقات...</div> : null}

            {(visibleExistingAttachments.length || newFiles.length) ? (
              <div className="progress-attachment-list">
                {visibleExistingAttachments.map((item) => (
                  <div className="progress-attachment-item" key={item.id}>
                    <span className="progress-attachment-item__icon">
                      {item.mime_type === 'application/pdf' ? <FileText size={18} /> : item.mime_type?.startsWith('image/') ? <FileImage size={18} /> : item.mime_type === 'application/vnd.ms-excel' || item.mime_type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ? <FileSpreadsheet size={18} /> : <Paperclip size={18} />}
                    </span>
                    <div><strong>{item.file_name}</strong><small>{attachmentKind(item.mime_type, item.file_name)} · {fileSize(item.file_size)} · محفوظ</small></div>
                    {item.url ? <a href={item.url} target="_blank" rel="noreferrer">فتح</a> : null}
                    {permissions.canDeleteProjectProgress ? <button type="button" onClick={() => markAttachmentForRemoval(item.id)} aria-label={`حذف ${item.file_name}`}><Trash2 size={15} /></button> : null}
                  </div>
                ))}
                {newFiles.map((file, index) => (
                  <div className="progress-attachment-item is-new" key={`${file.name}-${file.size}-${index}`}>
                    <span className="progress-attachment-item__icon">
                      {file.type === 'application/pdf' ? <FileText size={18} /> : file.type?.startsWith('image/') ? <FileImage size={18} /> : file.type === 'application/vnd.ms-excel' || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ? <FileSpreadsheet size={18} /> : <Paperclip size={18} />}
                    </span>
                    <div><strong>{file.name}</strong><small>{attachmentKind(file.type, file.name)} · {fileSize(file.size)} · جاهز للرفع</small></div>
                    <button type="button" onClick={() => setNewFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`إزالة ${file.name}`}><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="progress-attachments-empty"><Paperclip size={17} /> لا توجد مرفقات مضافة.</div>
            )}
          </div>
        ) : null}
      </section>
          ) : null}

          <div className="progress-wizard-nav">
            <span>الخطوة {currentStep} من 3</span>
            <div>
              {onCancel ? <button className="btn btn-ghost" type="button" onClick={onCancel}>إلغاء</button> : null}
              {currentStep > 1 ? <button className="btn btn-secondary" type="button" onClick={() => moveToStep(currentStep - 1)}>السابق</button> : null}
              {currentStep < 3 ? <button className="btn btn-primary" type="button" onClick={() => moveToStep(currentStep + 1)}>التالي</button> : null}
            </div>
          </div>
        </main>

        <aside className="progress-wizard-summary" aria-label="ملخص متابعة المشروع">
          <div className="progress-wizard-summary__head">
            <span>ملخص المتابعة</span>
            <strong>{projectDisplayName}</strong>
            <small>{form.report_date ? date(form.report_date) : 'بدون تاريخ'}</small>
          </div>

          <div className="progress-wizard-summary__status">
            <span>حالة المشروع</span>
            <strong>{categoryLabel}</strong>
          </div>

          <div className="progress-wizard-summary__metrics">
            <div className="progress-wizard-summary__executed"><span>المنفذ من التعاقد</span><strong>{executedQuantity.toLocaleString('en-US', { maximumFractionDigits: 2 })} م <em>من</em> {contractQuantity ? contractQuantity.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'} م</strong></div>
            <div><span>نسبة التنفيذ</span><strong>{executionPercent == null ? '—' : `${executionPercent.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`}</strong></div>
            <div><span>قيمة العقد</span><strong>{form.contract_value ? `${Number(form.contract_value).toLocaleString('en-US')} ج.م` : '—'}</strong></div>
            <div><span>المرفقات</span><strong>{attachmentCount} / {MAX_ATTACHMENTS}</strong></div>
          </div>

          <div className={`progress-wizard-summary__progress ${progressToneClass}`}>
            <span style={{ width: `${Math.max(0, Math.min(100, Number(executionPercent || 0)))}%` }} />
          </div>

          <div className="progress-wizard-summary__mode">
            {projectMode === 'linked' ? <><Database size={15} /><span>التنفيذ مرتبط بالإنتاجية تلقائيًا</span></> : <><PenLine size={15} /><span>التنفيذ إدخال يدوي</span></>}
          </div>
        </aside>
      </div>


      {initial?.source === 'excel_import' ? (
        <div className="progress-import-note"><FileSpreadsheet size={16} /> السجل ده مستورد من Excel، والنسخة الأصلية من أرقامه محفوظة للمراجعة.</div>
      ) : null}

      {currentStep === 3 ? (
      <div className="progress-form-actions">
        {!initial && saved ? <button className="btn btn-ghost" type="button" disabled={submitting} onClick={() => {
          requestRef.current = null
          setSaved(false)
          setSaveAlias(false)
          setForm({ ...emptyForm, report_date: businessToday })
          setNewFiles([])
          setExistingAttachments([])
          setRemoveAttachmentIds([])
          setProjectMode('linked')
          setCurrentStep(1)
          setDetailTab('details')
        }}>تسجيل متابعة جديدة</button> : null}
        <button className="btn btn-primary" type="submit" disabled={submitting}>
          {projectMode === 'linked' ? <Link2 size={16} /> : <Save size={16} />}
          {submitting ? 'جاري الحفظ...' : initial ? 'حفظ التعديلات' : 'حفظ المتابعة'}
        </button>
      </div>
      ) : null}
    </form>
  )
}
