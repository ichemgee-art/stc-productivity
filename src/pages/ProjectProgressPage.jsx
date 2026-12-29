import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Maximize2, Minimize2, Paperclip, Pencil, Plus, Search, Trash2, SlidersHorizontal, MapPin, X, ExternalLink, List, Rows3 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PROJECT_PROGRESS_CATEGORIES, projectCategoryLabel, progressMetersById } from '../lib/projectProgress'
import { appService } from '../services/appService'
import { useAuth } from '../context/AuthContext'
import { useFeedback } from '../context/FeedbackContext'
import Modal from '../components/Modal'
import ProjectProgressForm from '../components/ProjectProgressForm'
import ExportButtons from '../components/ExportButtons'
import { indexProjects, matches, sortProjects, reviewers, reviewKeys, categoryOf, modeName, sourceName } from '../lib/progressFilters'
import '../styles/portfolio.css'
import { useSessionState } from '../lib/sessionCache'

import { date as displayDate } from '../lib/format'

const displayNumber = (value) => {
  if (value == null || value === '') return '—'
  const numeric = Number(value)
  return Number.isFinite(numeric)
    ? numeric.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : '—'
}

const categories=[...PROJECT_PROGRESS_CATEGORIES,{value:'unknown',label:'غير مصنف',shortLabel:'غير مصنف'}]
const labels={search:'البحث',number:'رقم المشروع',location:'الموقع',responsible_team:'الطاقم',contract_type:'نوع التعاقد',source:'مصدر التسجيل',execution_mode:'التنفيذ',files:'المرفقات',when:'المراجع',reviewed:'وجود التاريخ',from:'من',to:'إلى',min:'أقل نسبة %',max:'أعلى نسبة %',low:'أقل قيمة عقد',high:'أعلى قيمة عقد'}
const options={execution_mode:{linked:'تلقائي',manual:'يدوي'},source:{excel_import:'Excel',app:'النظام'},files:{yes:'يوجد',no:'بدون'},when:{...reviewers,latest:'آخر مراجعة'},reviewed:{yes:'نعم',no:'لا'}}
const orders={'display_number:asc':'رقم المشروع','project:asc':'اسم المشروع','latest:desc':'الأحدث مراجعة','latest:asc':'الأقدم مراجعة','execution_percent:desc':'الأعلى تنفيذًا','execution_percent:asc':'الأقل تنفيذًا','contract_value:desc':'الأعلى قيمة'}
const meters=n=>n==null?'—':displayNumber(n)+' م'
const cost=n=>n==null?'—':displayNumber(n)+' ج.م'
function Details({r}){
  const parts=[
    ['المراجعات وبيانات المشروع',[...reviewKeys.map(k=>[reviewers[k],r[k]?displayDate(r[k]):'غير مسجلة']),['مصدر التسجيل',r.source==='excel_import'?'استيراد من Excel':'تسجيل داخل النظام'],['الاسم المرتبط',r.currentName],['الحالة',projectCategoryLabel(r.project_category)]]],
    ['العقد والتنفيذ',[['نوع التعاقد',r.contract_type],['قيمة العقد',cost(r.contract_value)],['كمية التعاقد الأصلية',meters(r.original_contract_quantity)],['التعاقد شامل البنود المحمّلة',meters(r.contract_quantity)],...(r.execution_mode==='linked'?[['قبل النظام',meters(r.historical_before_system)],['من الإنتاجية',meters(r.productivity_meters)]]:[]),['المنفذ',meters(r.executed_quantity)]]],
    ['الفريق والملاحظات',[['الطاقم المسؤول',r.responsible_team],['الموقف المالي',r.financial_status],['ملاحظات',r.notes]]]
  ]
  return <div className="pf-detail">{parts.map(([title,pairs])=><section key={title}><h4>{title}</h4><dl>{pairs.map(([k,v])=><div key={k}><dt>{k}</dt><dd className={v==null||v==='—'||v==='غير مسجلة'||/^[\sـ–—-]*$/.test(v)?'pf-missing':''}>{!v||v==='—'||/^[\sـ–—-]*$/.test(v)?'غير مسجل':v}</dd></div>)}</dl></section>)}</div>
}

export default function ProjectProgressPage() {
  const { permissions } = useAuth()
  const feedback = useFeedback()
  const queryClient = useQueryClient()
  const [f,setF]=useSessionState('portfolio:filters:reviews',{})
  const [cats,setCats]=useSessionState('portfolio:categories',[])
  const [sort,setSort]=useSessionState('portfolio:sort:reviews','display_number:asc')
  const [compact,setCompact]=useSessionState('portfolio:compact',false)
  const [advanced,setAdvanced]=useState(false)
  const [opened,setOpened]=useState([])
  const set=(k,v)=>setF(old=>({...old,[k]:v}))
  const reset=()=>{setF({});setCats([])}
  const toggle=c=>setCats(prev=>prev.includes(c)?prev.filter(v=>v!==c):[...prev,c])
  const [editing, setEditing] = useState(null)
  const [tableExpanded, setTableExpanded] = useState(false)
  const [recentlyUpdatedId, setRecentlyUpdatedId] = useState(null)
  const highlightTimerRef = useRef(null)


  useEffect(() => () => {
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current)
  }, [])

  useEffect(() => {
    if (!tableExpanded) return undefined

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setTableExpanded(false)
    }
    window.addEventListener('keydown', closeOnEscape)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [tableExpanded])

  const rowsQuery = useQuery({
    queryKey: ['project-progress', 'rows'],
    queryFn: appService.projectProgressRows,
  })
  const refsQuery = useQuery({ queryKey: ['project-progress', 'references'], queryFn: appService.projectProgressReferences })
  const productivityQuery = useQuery({
    queryKey: ['project-progress', 'historical-productivity'],
    queryFn: appService.projectProgressProductivity,
  })

  const projectMetersMap = useMemo(() => progressMetersById(productivityQuery.data), [productivityQuery.data])

  const rows=useMemo(()=>indexProjects(rowsQuery.data||[],refsQuery.data?.projects),[rowsQuery.data,refsQuery.data])
  const base=useMemo(()=>rows.filter(r=>matches(r,f)),[rows,f])
  const filtered=useMemo(()=>sortProjects(base.filter(r=>!cats.length||cats.includes(categoryOf(r))),sort),[base,cats,sort])
  const active=Object.entries(f).filter(([,v])=>v)
  const allOpen=filtered.length>0&&filtered.every(r=>opened.includes(r.id))
  const select=(k,values=options[k])=><label key={k}>{labels[k]}<select value={f[k]||''} onChange={e=>set(k,e.target.value)}><option value="">{k==='when'?'أي مراجعة':k==='reviewed'&&f.when?'مسجل':'الكل'}</option>{Object.entries(values).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
  const field=(k,type='number')=><label key={k}>{labels[k]}<input type={type} min={type==='number'?0:undefined} step={type==='number'?'any':undefined} value={f[k]||''} onChange={e=>set(k,e.target.value)}/>{type==='date'&&f[k]&&<small>{displayDate(f[k])}</small>}</label>
  const invalid=(f.from&&f.to&&f.from>f.to)||[['min','max'],['low','high']].some(([a,b])=>f[a]&&f[b]&&+f[a]>+f[b])
  const excelSheets = useMemo(() => [{
    name: 'متابعة المشاريع',
    subtitle: `STC Productivity System · ${filtered.length} مشروع معروض`,
    rows: filtered.map((row) => ({
      'رقم': row.display_number ?? '',
      'طريقة التنفيذ':modeName(row), 'مصدر التسجيل':sourceName(row),
      'المشروع': row.project || '',
      'الموقع': row.location || '',
      'حالة المشروع': projectCategoryLabel(row.project_category),
      'آخر مراجعة - م. يحيى حسين': displayDate(row.review_yahya_date),
      'آخر مراجعة - م. مارينا سامي': displayDate(row.review_marina_date),
      'آخر مراجعة - م. عبدالرحمن حسين': displayDate(row.review_abdelrahman_date),
      'كميات التعاقد + البنود المحملة على القطاعات': row.contract_quantity == null ? '' : Number(row.contract_quantity),
      'الكميات المنفذة': row.executed_quantity == null ? '' : Number(row.executed_quantity),
      'نسبة التنفيذ %': row.execution_percent == null ? '' : Number(row.execution_percent),
      'كمية التعاقد الأصلية': row.original_contract_quantity == null ? '' : Number(row.original_contract_quantity),
      'قيمة العقد (ج.م)': row.contract_value == null ? '' : Number(row.contract_value),
      'الموقف المالي': row.financial_status || '',
      'نوع التعاقد': row.contract_type || '',
      'الطاقم المسئول': row.responsible_team || '',
      'ملاحظات': row.notes || '',
      'المرفقات': Number(row.attachment_count || 0),
    })),
  }], [filtered])

  const mutation = useMutation({
    mutationFn: async ({ payload, newFiles, removeAttachmentIds }) => {
      const saved = await appService.saveProjectProgress(payload)
      try {
        await appService.syncProjectProgressAttachments(saved.id, { newFiles, removeAttachmentIds })
      } catch (error) {
        error.projectProgressSaved = saved
        throw error
      }
      return saved
    },
    onSuccess: async (data, variables) => {
      const updatedId = data?.id || variables?.id || null
      setEditing(null)
      await queryClient.invalidateQueries({ queryKey: ['project-progress'] })
      if (updatedId) {
        if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current)
        setRecentlyUpdatedId(updatedId)
        highlightTimerRef.current = window.setTimeout(() => setRecentlyUpdatedId(null), 1800)
      }
      feedback.success(
        'تم حفظ التعديل',
        `تم تحديث متابعة ${variables.payload?.project_name || 'المشروع'} والحسابات والمرفقات اتحدثت بنجاح.`,
      )
    },
    onError: async (error) => {
      if (error.projectProgressSaved) {
        setEditing((current) => current
          ? { ...current, updated_at: error.projectProgressSaved.updated_at || current.updated_at }
          : current)
        await queryClient.invalidateQueries({ queryKey: ['project-progress'] })
        feedback.error(
          'تم حفظ البيانات وتعذر رفع المرفق',
          error.message || 'بيانات المشروع محفوظة، لكن المرفق لم يكتمل. جرّب رفع الملف مرة أخرى.',
        )
        return
      }
      feedback.error('تعذر حفظ التعديل', error.message || 'حدث خطأ غير متوقع')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: appService.deleteProjectProgress,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['project-progress'] })
      feedback.deleted('تم حذف المتابعة', 'تم حذف السجل من متابعة المشاريع بنجاح.')
    },
    onError: (error) => feedback.error('تعذر حذف المتابعة', error.message || 'حدث خطأ غير متوقع'),
  })

  const openEdit = (row) => {
    setTableExpanded(false)
    setEditing(row)
    feedback.info('وضع التعديل', `تم فتح متابعة ${row.project || 'المشروع'} للتعديل.`, 2200)
  }

  const remove = async (row) => {
    if (!permissions.canDeleteProjectProgress) return
    setTableExpanded(false)
    const accepted = await feedback.confirm({
      title: 'حذف متابعة المشروع؟',
      message: 'الحذف نهائي لهذا السجل فقط ولن يحذف المشروع أو عمليات الإنتاجية.',
      details: `${row.project || 'مشروع'} · رقم ${row.display_number ?? '—'}${row.source === 'excel_import' ? ' · مستورد من Excel' : ''}`,
      confirmLabel: 'حذف المتابعة',
      cancelLabel: 'إلغاء',
      tone: 'danger',
    })
    if (!accepted) return
    await deleteMutation.mutateAsync(row.id)
  }

  if (rowsQuery.isLoading || refsQuery.isLoading || productivityQuery.isLoading) return <div className="page-loader">جاري تحميل متابعة المشاريع...</div>
  if (rowsQuery.isError || refsQuery.isError || productivityQuery.isError) return <div className="page-error">{rowsQuery.error?.message || refsQuery.error?.message || productivityQuery.error?.message || 'تعذر تحميل المتابعة'}</div>

  return <div className={'pf'+(tableExpanded?' pf-full':'')+(compact?' pf-compact':'')} dir="rtl">
    <section className="pf-tools">
      <div className="pf-line">
        <div className="pf-search"><Search size={19}/><input type="search" aria-label="بحث في المشاريع" placeholder="ابحث بالاسم أو الموقع أو الملاحظات أو التاريخ أو #رقم المشروع" value={f.search||''} onChange={e=>set('search',e.target.value)}/></div>
        <button className="pf-btn" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}><SlidersHorizontal size={16}/> الفلاتر {active.filter(([k])=>k!=='search').length||''}</button>
        {filtered.length>0&&<ExportButtons filename="project-progress" excelSheets={excelSheets} compact showSuccess/>}
        {permissions.canManageProjectProgress&&<Link className="btn btn-primary" to="/project-progress/new"><Plus size={17}/> تسجيل متابعة</Link>}
      </div>
      <div className="pf-tabs" role="group" aria-label="حالات المشاريع">
        <button aria-pressed={!cats.length} onClick={()=>setCats([])}>كل الحالات <b>{base.length}</b></button>
        {categories.map(c=><button key={c.value} className={'status-'+c.value} title={c.label} aria-pressed={cats.includes(c.value)} onClick={()=>toggle(c.value)}><i/>{c.shortLabel}<b>{base.filter(r=>categoryOf(r)===c.value).length}</b></button>)}
      </div>
      {advanced&&<div className="pf-fields">
        <div>{field('number','text')}
        {['location','contract_type','responsible_team'].map(k=>select(k,Object.fromEntries([['__none__','غير مسجل'],...[...new Set(rows.map(r=>r[k]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ar')).map(v=>[v,v])])))}
        </div><div>{select('execution_mode')}{select('source')}{select('files')}</div>
        <div>{select('when')}{select('reviewed')}{field('from','date')}{field('to','date')}</div>
        <div>{field('min')}{field('max')}{field('low')}{field('high')}</div>
      </div>}
      {(active.length>0||cats.length>0)&&<div className="pf-chips">
        {cats.map(c=><button key={c} onClick={()=>toggle(c)}>{projectCategoryLabel(c)} <X size={13}/></button>)}
        {active.map(([k,v])=><button key={k} onClick={()=>set(k,'')}>{labels[k]} · {options[k]?.[v]||(v==='__none__'?'غير مسجل':['from','to'].includes(k)?displayDate(v):v)}<X size={13}/></button>)}
        <button className="pf-reset" onClick={reset}>مسح الكل</button>
      </div>}
      {invalid&&<p role="alert">بداية النطاق أكبر من نهايته. راجع التواريخ أو القيم المحددة.</p>}
    </section>
    <div className="pf-line pf-bar">
      <strong aria-live="polite">{filtered.length} من {rows.length} مشروع</strong>
      <select aria-label="ترتيب المشاريع" value={sort} onChange={e=>setSort(e.target.value)}>{Object.entries(orders).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select>
      <button disabled={!filtered.length} className="pf-btn" onClick={()=>setOpened(allOpen?[]:filtered.map(r=>r.id))}>{allOpen?<ChevronUp size={16}/>:<ChevronDown size={16}/>}{allOpen?'طي التفاصيل':'عرض كل التفاصيل'}</button>
      <button className="pf-btn" title="تغيير كثافة العرض" onClick={()=>setCompact(!compact)}>{compact?<Rows3 size={16}/>:<List size={16}/>}{compact?'عرض مريح':'عرض مضغوط'}</button>
      <button className="pf-btn" aria-label={tableExpanded?'تصغير العرض':'ملء الشاشة'} title={tableExpanded?'تصغير العرض':'ملء الشاشة'} onClick={()=>setTableExpanded(!tableExpanded)}>{tableExpanded?<Minimize2 size={17}/>:<Maximize2 size={17}/>}</button>
    </div>
    <section className="pf-list">
      <div className="pf-grid pf-head"><span>المشروع والموقع</span><span>الحالة</span><span>التنفيذ والتعاقد</span><span>قيمة العقد</span><span>آخر مراجعة</span><span>الإجراءات</span></div>
      {filtered.map(r=>{
        const open=opened.includes(r.id)
        const path='/project-progress/'+r.id
        const percent=r.execution_percent
        const latestNames=reviewKeys.filter(k=>r.latest&&r[k]===r.latest).map(k=>reviewers[k].split(' ')[1]).join('، ')
        return <article key={r.id} className={(open?'pf-open ':'')+(recentlyUpdatedId===r.id?'pf-saved':'')}>
          <div className="pf-grid pf-row">
            <div className="pf-name">
              <button className="pf-icon" aria-expanded={open} aria-label={(open?'طي تفاصيل ':'عرض تفاصيل ')+(r.project||r.display_number)} onClick={()=>setOpened(prev=>open?prev.filter(id=>id!==r.id):[...prev,r.id])}>{open?<ChevronUp size={17}/>:<ChevronDown size={17}/>}</button>
              <div><Link to={path}><bdi dir="ltr">{r.display_number==null?'بدون رقم':'#'+r.display_number}</bdi> {r.project||'بدون اسم'} <ExternalLink size={12}/></Link>
              <small><MapPin size={13}/>{r.location||'الموقع غير مسجل'}</small></div>
            </div>
            <div><span className={'pf-badge status-'+categoryOf(r)} title={projectCategoryLabel(r.project_category)}><i/>{projectCategoryLabel(r.project_category,{short:true})}</span></div>
            <div className="pf-progress">
              <div><b dir="ltr">{percent==null?'—':displayNumber(percent)+'%'}</b><small>{r.execution_mode==='linked'?'تلقائي':'يدوي'}</small></div>
              <div className="pf-track"><i style={{width:Math.min(100,Math.max(0,Number(percent||0)))+'%',background:percent>100?'#df9722':percent>=100?'#168462':undefined}}/></div>
              <small>{meters(r.executed_quantity)} من {meters(r.contract_quantity)}</small>
            </div>
            <div className="pf-cost"><small>قيمة العقد</small><b>{cost(r.contract_value)}</b></div>
            <div className="pf-review"><small>آخر مراجعة</small>{r.latest?<><b>{displayDate(r.latest)}</b><small>{latestNames}</small></>:'بدون مراجعة'}</div>
            <div className="pf-actions">
              <Link className="pf-icon" to={path+'#attachments'} title="المرفقات" aria-label={'المرفقات '+r.attachment_count}><Paperclip size={15}/>{r.attachment_count||0}</Link>
              {permissions.canManageProjectProgress&&<button className="pf-icon" title="تعديل" aria-label={'تعديل '+r.project} onClick={()=>openEdit(r)}><Pencil size={15}/></button>}
              {permissions.canDeleteProjectProgress&&<button className="pf-icon pf-danger" title="حذف" disabled={deleteMutation.isPending} aria-label={'حذف '+r.project} onClick={()=>remove(r)}><Trash2 size={15}/></button>}
            </div>
          </div>
          {open&&<Details r={r}/>}
        </article>
      })}
      {!filtered.length&&<div className="pf-empty"><strong>مفيش مشاريع مطابقة</strong>{f.search&&rows.some(r=>matches(r,{search:f.search}))&&<p>البحث مطابق لـ {rows.filter(r=>matches(r,{search:f.search})).length} مشروع خارج الفلاتر الحالية.</p>}
      {f.search&&(cats.length||active.length>1)?<button className="pf-btn" onClick={()=>{setCats([]);setF({search:f.search})}}>البحث في كل المشاريع</button>:null}
      <button className="pf-btn" onClick={reset}>مسح كل الفلاتر</button></div>}
    </section>
      <Modal open={Boolean(editing)} title={editing ? `تعديل متابعة — ${editing.project || 'مشروع'}` : 'تعديل المتابعة'} onClose={() => setEditing(null)} width="xl">
        {editing ? (
          <ProjectProgressForm
            references={refsQuery.data}
            projectMetersMap={projectMetersMap}
            initial={editing}
            submitting={mutation.isPending}
            onCancel={() => setEditing(null)}
            onSubmit={(submission) => mutation.mutateAsync(submission)}
          />
        ) : null}
      </Modal>
    </div>
}
