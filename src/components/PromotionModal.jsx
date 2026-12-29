import { useState } from 'react'
import { ArrowUpRight, CalendarDays, ShieldCheck } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { appService } from '../services/appService'
import { date, money, roleLabels, weekdayName } from '../lib/format'
import { promotionRoles, previousDay } from '../lib/personPromotions'
import { useFeedback } from '../context/FeedbackContext'
import Modal from './Modal'

const cairoToday = () => {
 const parts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Africa/Cairo'}).formatToParts(new Date())
 return ['year','month','day'].map(t=>parts.find(p=>p.type===t)?.value).join('-')
}
const cents=v=>Math.round(Number(v)*100)
const signed=v=>(v>0?'+':v<0?'−':'')+money(Math.abs(v)/100)
function Preview({plan}){
 const operations=plan.operations||[]
 const totals=new Map()
 operations.forEach(op=>op.after_people.forEach(after=>{
  const before=op.before_people.find(p=>p.person_id===after.person_id)
  const id=after.person_id
  const current=totals.get(id)||{name:after.name,before:0,after:0}
  current.before+=cents(before.share_amount)
  current.after+=cents(after.share_amount)
  totals.set(id,current)
 }))
 return <section className="promotion-preview">
  <div className="audit-operation-context"><span>عدد العمليات المتأثرة <b>{operations.length}</b></span><span>تاريخ السريان (شامل) <b>{date(plan.effective_on)}</b></span><span>الدور <b>{roleLabels[plan.old_role]} ← {roleLabels[plan.new_role]}</b></span></div>
  <p className="form-hint">كل الإنتاجية قبل {date(plan.effective_on)} تظل كما هي. تتم إعادة توزيع العمليات من هذا اليوم وفق قواعد التوزيع الحالية، مع ثبات الأمتار والسعر والإجمالي. العمليات المتأثرة تعود لحالة لم تتم المراجعة.</p>
  {operations.length>0 ? <>
   <h4>إجمالي التأثير على الأشخاص</h4>
   <div className="audit-table-scroll"><table className="audit-detail-table"><thead><tr><th>الشخص</th><th>قبل</th><th>بعد</th><th>الفرق</th></tr></thead><tbody>{[...totals].map(([id,t])=><tr key={id}><td>{t.name}</td><td>{money(t.before/100)}</td><td>{money(t.after/100)}</td><td className={t.after>t.before?'audit-positive':t.after<t.before?'audit-negative':''}>{signed(t.after-t.before)}</td></tr>)}</tbody></table></div>
   {operations.map(op=><details key={op.id} className="promotion-operation"><summary>{date(op.work_date)} · {op.project} · {op.section}</summary><div className="audit-table-scroll"><table className="audit-detail-table"><thead><tr><th>الشخص</th><th>قبل</th><th>بعد</th><th>الفرق</th></tr></thead><tbody>{op.after_people.map(a=>{const b=op.before_people.find(p=>p.person_id===a.person_id);const delta=cents(a.share_amount)-cents(b.share_amount);return <tr key={a.person_id}><td>{a.name}<small>{roleLabels[b.role]}{b.role!==a.role?' ← '+roleLabels[a.role]:''}</small></td><td>{money(b.share_amount)}</td><td>{money(a.share_amount)}</td><td className={delta>0?'audit-positive':delta<0?'audit-negative':''}>{signed(delta)}</td></tr>})}</tbody></table></div></details>)}
  </>:<p className="form-hint">لا توجد عمليات مسجلة تحتاج إعادة توزيع من هذا التاريخ.</p>}
 </section>
}
export default function PromotionModal({person,onClose}){
 const queryClient=useQueryClient(),feedback=useFeedback()
 const oldRole=person?.current_role||person?.role
 const options=promotionRoles.slice(promotionRoles.indexOf(oldRole)+1)
 const [newRole,setNewRole]=useState(options[0]||'')
 const [effectiveOn,setEffectiveOn]=useState(cairoToday)
 const [plan,setPlan]=useState(null)
 const [error,setError]=useState('')
 const [confirmed,setConfirmed]=useState(false)
 const preview=useMutation({mutationFn:appService.previewPromotion,onSuccess:p=>{setPlan(p);setConfirmed(false);setError('')},onError:e=>setError(e.message)})
 const apply=useMutation({mutationFn:appService.applyPromotion,onSuccess:async result=>{await queryClient.invalidateQueries();feedback.success('تم اعتماد الترقية', 'تم تحديث الدور وإعادة توزيع '+result.affected_operations+' عملية، وحفظ سجل التعديلات.');onClose()},onError:e=>{setError(e.message);setPlan(null);setConfirmed(false)}})
 const busy=preview.isPending||apply.isPending
 const input={personId:person?.id,newRole,effectiveOn}
 const change=(setter,value)=>{setter(value);setPlan(null);setConfirmed(false);setError('')}
 return <Modal open={Boolean(person)} title={'ترقية '+(person?.name||'')} width="lg" onClose={()=>{if(!busy)onClose()}}>
   <form className="modal-form promotion-form" onSubmit={e=>{e.preventDefault();if(!busy&&newRole&&effectiveOn)preview.mutate(input)}}>
    <div className="promotion-role-pair"><span><small>الدور الحالي</small><b>{roleLabels[oldRole]}</b></span><ArrowUpRight size={22}/><span><small>الدور الجديد</small><b>{roleLabels[newRole]||'—'}</b></span></div>
    <label className="field"><span>الترقية إلى</span><select value={newRole} disabled={busy} onChange={e=>change(setNewRole,e.target.value)}>{options.map(r=><option value={r} key={r}>{roleLabels[r]}</option>)}</select></label>
    <label className="field"><span><CalendarDays size={15}/> تاريخ بدء الدور الجديد (اليوم المحدد مشمول)</span><input type="date" value={effectiveOn} max={cairoToday()} required disabled={busy} onChange={e=>change(setEffectiveOn,e.target.value)}/>{effectiveOn && <small className="date-day-hint">{weekdayName(effectiveOn)}</small>}</label>
    <div className="form-hint"><ShieldCheck size={16}/> الدور السابق مستمر حتى {effectiveOn?date(previousDay(effectiveOn)):'—'}، والدور الجديد من {effectiveOn?date(effectiveOn):'—'}.</div>
    <button type="submit" className="btn btn-secondary" disabled={busy||!newRole||!effectiveOn}>{preview.isPending?'جاري المعاينة...':'معاينة التأثير المالي'}</button>
    {plan&&<><Preview plan={plan}/><label className="toggle-row"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/><span>راجعت التوزيع قبل وبعد وأوافق على الترقية وتحديث المستحقات المتأثرة فقط.</span></label><button className="btn btn-primary" type="button" disabled={!confirmed||busy} onClick={()=>apply.mutate({...input,token:plan.token})}>{apply.isPending?'جاري الاعتماد...':'اعتماد الترقية وإعادة التوزيع'}</button></>}
    {error&&<div role="alert" className="form-error">{error}</div>}
   </form>
 </Modal>
}
