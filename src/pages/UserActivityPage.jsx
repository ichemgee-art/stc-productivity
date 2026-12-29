import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Activity, CalendarDays, ClipboardList, Clock3, LogIn, RefreshCw, Ruler, Search, UserRound, UsersRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { date, dateTime, money, number, roleLabels, weekdayName } from '../lib/format'
import { activityStats, filterUserActivity } from '../lib/userActivity'
import { projectCategoryLabel } from '../lib/projectProgress'
import { loadUserActivity } from '../services/userActivityService'
import ExportButtons from '../components/ExportButtons'
import EmptyState from '../components/EmptyState'

const categories = [['','كل النشاط'],['entries','تسجيل إنتاجية جديدة'],['productivity','كل نشاط الإنتاجية'],['progress','متابعة المشاريع'],['session','الدخول والخروج'],['other','باقي النشاط']]
const empty = { events: [], accounts: [], unassignedCreations: 0 }
const displayNumber = (value, suffix='') => value === null ? 'غير مسجل' : number(value) + suffix

function ActivityDetails({ event }) {
  const details = [
    event.workDate && ['تاريخ العمل / المتابعة',date(event.workDate)],
    event.project && ['المشروع',event.project],
    event.section && ['القطاع',event.section],
    event.meters !== null && ['الأمتار',number(event.meters)+' م'],
    event.price !== null && ['سعر المتر',money(event.price)],
    event.total !== null && ['إجمالي العملية',money(event.total)],
    event.contractQuantity !== null && ['كمية التعاقد',number(event.contractQuantity)+' م'],
    event.executedQuantity !== null && ['المنفذ المسجل',number(event.executedQuantity)+' م'],
    event.contractValue !== null && ['قيمة التعاقد',money(event.contractValue)],
    event.progressCategory && ['تصنيف المشروع',projectCategoryLabel(event.progressCategory)],
    event.reviewStatus && ['المراجعة',event.reviewStatus==='reviewed'?'تمت المراجعة':'لم تتم المراجعة'],
    event.display && ['البيان',event.display],
    ...event.team,
    event.note && ['الملاحظة المسجلة',event.note],
  ].filter(Boolean)
  if (!details.length) return null
  return <details className="user-activity-detail"><summary>عرض تفاصيل التسجيل</summary>
    <dl>{details.map(([name,value],index)=><div key={name+index}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
  </details>
}

export default function UserActivityPage() {
  const { user, permissions } = useAuth()
  const [filters,setFilters]=useState({account:'',category:'',from:'',to:'',search:''})
  const setFilter=(key,value)=>setFilters(prev=>({...prev,[key]:value}))
  const query=useQuery({
    queryKey:['admin-user-activity',user?.id],
    enabled: permissions.isAdmin && !!user?.id, queryFn:loadUserActivity,
    staleTime:0, refetchInterval:30_000, refetchOnWindowFocus:true,
  })
  const model=query.data || empty
  const byPeriod=useMemo(()=>filterUserActivity(model.events,{from:filters.from,to:filters.to}),[model.events,filters.from,filters.to])
  const events=useMemo(()=>filterUserActivity(model.events,filters),[model.events,filters])
  const stats=activityStats(events)
  const accounts=useMemo(()=>model.accounts.map(account=>({...account,stats:activityStats(byPeriod.filter(event=>event.actor.id===account.id))})),[model.accounts,byPeriod])
  const days=useMemo(()=>{
    const groups=new Map()
    for(const event of events){const key=event.day||'unknown';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(event)}
    return [...groups]
  },[events])
  const exportSheets=[{name:'نشاط المستخدمين',rows:events.map(event=>({
    'وقت التسجيل بالقاهرة':dateTime(event.occurredAt),'الحساب':event.actor.display_name,'البريد الإلكتروني':event.actor.email||'—',
    'النشاط':event.title,'تاريخ العمل':date(event.workDate),'المشروع':event.project||'—','القطاع':event.section||'—',
    'الأمتار':event.meters??'—','الإجمالي':event.total??'—','المشاركون':event.team.map(([name,value])=>name+': '+value).join(' | '),
    'الملاحظات':event.note||'—',
  }))}]
  if(!permissions.isAdmin) return null
  if(query.isLoading) return <div className="page-loader">جاري تحميل سجل الحسابات...</div>
  if(query.isError) return <div className="page-error">{query.error?.message||'تعذر تحميل سجل المستخدمين'} <button type="button" className="btn btn-secondary" onClick={()=>query.refetch()}>إعادة المحاولة</button></div>
  return <div className="page-stack user-activity-page">
    <section className="users-admin-hero">
      <div><h2>متابعة إدخالات المستخدمين</h2><p>وقت التسجيل الفعلي بالقاهرة، وتاريخ العمل، والبيانات التي سجّلها كل حساب.</p></div>
      <button type="button" className="btn btn-secondary" onClick={()=>query.refetch()} disabled={query.isFetching}><RefreshCw size={16}/> {query.isFetching?'جاري التحديث...':'تحديث'}</button>
    </section>
    <section className="users-admin-stats user-activity-kpis">
      <article><ClipboardList size={19}/><div><span>عمليات الإنتاجية المضافة</span><strong>{number(stats.entries)}</strong></div></article>
      <article><Ruler size={19}/><div><span>الأمتار المسجلة</span><strong>{number(stats.meters)} م</strong></div></article>
      <article><CalendarDays size={19}/><div><span>أيام إدخال الإنتاجية</span><strong>{number(stats.days)}</strong></div></article>
      <article><LogIn size={19}/><div><span>جلسات الدخول المسجلة</span><strong>{number(stats.logins)}</strong></div></article>
    </section>
    {stats.missingMeters>0 && <p className="form-hint">بعض السجلات لا تحتوي على كمية محفوظة؛ مجموع الأمتار يشمل القيم المعروفة فقط.</p>}
    <section className="panel user-activity-panel">
      <header className="panel-header"><div><h3><UsersRound size={19}/> حسابات المستخدمين</h3><p>اختار حساب لعرض نشاطه بالتفصيل خلال الفترة المحددة.</p></div><button type="button" className="btn btn-ghost btn-sm" onClick={()=>setFilter('account','')}>كل الحسابات</button></header>
      <div className="user-activity-accounts">
        {accounts.map(account=><button type="button" key={account.id} className={'user-activity-account '+(filters.account===account.id?'selected':'')} onClick={()=>setFilter('account',filters.account===account.id?'':account.id)} aria-pressed={filters.account===account.id}>
          <div className="user-activity-account-head"><span className="user-avatar"><UserRound size={17}/></span><span><strong>{account.display_name}</strong><small dir="ltr">{account.email||'بريد غير محفوظ'}</small></span><span className="status-pill neutral">{account.archived?'حساب سابق':roleLabels[account.app_role]||'بدون دور'}</span></div>
          <div className="user-activity-account-numbers"><span><b>{number(account.stats.entries)}</b> إنتاجية</span><span><b>{number(account.stats.progress)}</b> متابعة</span><span><b>{number(account.stats.logins)}</b> دخول</span></div>
          <small className="user-activity-last"><Clock3 size={13}/> آخر نشاط: {account.stats.latest?dateTime(account.stats.latest):'لا يوجد نشاط في الفترة'}</small>
        </button>)}
      </div>
    </section>
    <section className="panel user-activity-panel">
      <header className="panel-header"><div><h3><Activity size={18}/> السجل اليومي</h3><p>{number(events.length)} حدث مسجل · التوقيت بتوقيت القاهرة</p></div>{events.length>0&&<ExportButtons filename="stc-user-activity" excelSheets={exportSheets} compact/>}</header>
      <div className="user-activity-filters">
        <label className="field"><span>الحساب</span><select value={filters.account} onChange={e=>setFilter('account',e.target.value)}><option value="">كل الحسابات</option>{accounts.map(account=><option key={account.id} value={account.id}>{account.display_name} — {account.email||'بدون بريد'}</option>)}</select></label>
        <label className="field"><span>النشاط</span><select value={filters.category} onChange={e=>setFilter('category',e.target.value)}>{categories.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <label className="field"><span>من وقت التسجيل</span><input type="date" value={filters.from} max={filters.to||undefined} onChange={e=>setFilter('from',e.target.value)}/>{filters.from&&<small className="date-day-hint">{weekdayName(filters.from)}</small>}</label>
        <label className="field"><span>إلى وقت التسجيل</span><input type="date" value={filters.to} min={filters.from||undefined} onChange={e=>setFilter('to',e.target.value)}/>{filters.to&&<small className="date-day-hint">{weekdayName(filters.to)}</small>}</label>
        <label className="field"><span><Search size={14}/> بحث</span><input type="search" value={filters.search} onChange={e=>setFilter('search',e.target.value)} placeholder="مشروع، مستخدم، ملاحظة..."/></label>
        <button type="button" className="btn btn-ghost" onClick={()=>setFilters({account:'',category:'',from:'',to:'',search:''})}>مسح الفلاتر</button>
      </div>
      {model.unassignedCreations>0&&<p className="user-activity-legacy">يوجد {number(model.unassignedCreations)} تسجيل إضافة قديم بدون هوية حساب محفوظة. غير محسوب لأي مستخدم ولا يدخل في إحصائياتهم.</p>}
      {!events.length?<EmptyState title="لا يوجد نشاط مسجل للحساب أو الفترة المحددة" description="الإدخالات الجديدة ستظهر هنا تلقائيًا بعد حفظها."/>:
      <div className="user-activity-days">
        {days.map(([day,rows])=><section className="user-activity-day" key={day}>
          <div className="user-activity-day-head"><h4><CalendarDays size={18}/> {date(day)}</h4><span>{number(rows.length)} حدث</span></div>
          {rows.map(event=><article key={event.id} className="user-activity-event">
            <div className="user-activity-event-time"><Clock3 size={15}/><strong>{dateTime(event.occurredAt)}</strong></div>
            <div className="user-activity-event-main"><div className="user-activity-event-title"><span className={'user-activity-kind kind-'+event.category}>{event.title}</span><strong>{event.actor.display_name}</strong><small dir="ltr">{event.actor.email||'—'}</small></div>
              <p>{[event.project,event.section,event.display].filter(Boolean).join(' · ')|| (event.category==='session'?'جلسة الحساب':'حدث مسجل في سجل التعديلات')}</p>
              {event.workDate&&<span className="user-activity-workdate">تاريخ العمل: {date(event.workDate)}</span>}
              <ActivityDetails event={event}/>
            </div>
            {event.isEntry&&<div className="user-activity-meters"><strong>{displayNumber(event.meters,' م')}</strong><small>الكمية المسجلة</small></div>}
          </article>)}
        </section>)}
      </div>}
      <footer className="user-activity-foot"><Link to="/audit">سجل التعديلات الكامل والتفاصيل قبل وبعد</Link></footer>
    </section>
  </div>
}
