import { normalizeSearch } from './smartSearch.js'
import { date } from './format.js'
import { projectCategoryLabel } from './projectProgress.js'

export const reviewers = {review_yahya_date:'م. يحيى حسين',review_marina_date:'م. مارينا سامي',review_abdelrahman_date:'م. عبدالرحمن حسين'}
export const reviewKeys = Object.keys(reviewers)
export const lastReview = row => reviewKeys.map(k=>row[k]).filter(Boolean).sort().pop() || ''
export const categoryOf = row => row.project_category || 'unknown'
export const modeName = r => r.execution_mode === 'linked' ? 'تلقائي مرتبط بالإنتاجية' : 'يدوي'
export const sourceName = r => r.source === 'excel_import' ? 'Excel مستورد إكسل' : 'تسجيل النظام'
const digits = v => String(v??'').replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15))
const norm = v => normalizeSearch(digits(v).replace(/(\d)[,٬](?=\d{3}\b)/g,'$1').replace(/(\d)٫/g,'$1.'))
const numbers = ['contract_value','contract_quantity','original_contract_quantity','executed_quantity','manual_executed_quantity','historical_before_system','productivity_meters','execution_percent']
export function indexProjects(rows,projects=[]) {
  const names = new Map(projects.map(p=>[p.id,p.name]))
  return rows.map(r=>{
    const currentName=names.get(r.project_id)
    const name=[r.project,r.original_project_name,r.project_name_snapshot,currentName].filter(Boolean)
    const fields=[...name,r.location,r.financial_status,r.contract_type,r.responsible_team,r.notes,modeName(r),sourceName(r),projectCategoryLabel(r.project_category),projectCategoryLabel(r.project_category,{short:true}),r.display_number,
      r.attachment_count ? 'بمرفقات' : 'بدون مرفقات',
      ...['report_date',...reviewKeys].flatMap(k=>r[k]?[r[k],date(r[k]),reviewers[k],k==='review_abdelrahman_date'?'عبد الرحمن':'']:[]),
      ...numbers.flatMap(k=>r[k]==null?[]:[Number(r[k]),Number(r[k]).toFixed(2)])]
    return {...r,currentName,latest:lastReview(r),searchText:norm(fields.join(' ')),names:name.map(n=>norm(n).replaceAll(' ',''))}
  })
}
export function matches(r,f={}) {
  const q=digits(f.search).trim()
  if(/^#\s*\d+$/.test(q)){
    if(r.display_number==null || Number(q.slice(1))!==Number(r.display_number)) return false
  }else if(q){
    const term=norm(q.replace(/\b(\d{1,2})[/.–-](\d{1,2})[/.–-](\d{4})\b/g,(_,d,m,y)=>d.padStart(2,'0')+'/'+m.padStart(2,'0')+'/'+y))
    if (/^\d{1,4}[\/.-]\d{1,2}[\/.-]\d{2,4}$/.test(q)) {
      if(!['report_date',...reviewKeys].some(k=>r[k]&&(norm(r[k])===term||norm(date(r[k])).endsWith(' '+term))))return false
    }else if (/^[\d,٬]+(?:[.٫]\d+)?[%٪]?$/.test(q)) {
      const value=Number(q.replace(/[,٬%٪]/g,'').replace('٫','.'))
      if(!(/[%٪]/.test(q)?['execution_percent']:['display_number',...numbers]).some(k=>r[k]!=null && Number(Number(r[k]).toFixed(2))===value))return false
    }else if(!r.names.some(n=>n.includes(term.replaceAll(' ','')))&&!term.split(' ').every(t=>r.searchText.includes(t)))return false
  }
  for(const k of ['execution_mode','location','contract_type','source','responsible_team']){
    if(f[k] && (f[k]==='__none__'?!!r[k]:norm(r[k])!==norm(f[k])))return false
  }
  if(f.files && (Number(r.attachment_count)>0)!==(f.files==='yes'))return false
  if(f.number && String(r.display_number)!==digits(f.number).trim())return false
  for(const [key,min,max] of [['execution_percent','min','max'],['contract_value','low','high']]){
    if(f[min]||f[max]){
      if(r[key]==null || (f[min]&&Number(r[key])<Number(f[min])) || (f[max]&&Number(r[key])>Number(f[max])))return false
    }
  }
  const dates=f.when&&f.when!=='any'?[r[f.when]]:reviewKeys.map(k=>r[k])
  if(f.when && !f.reviewed && !dates.some(Boolean))return false
  if(f.reviewed && dates.some(Boolean)!==(f.reviewed==='yes'))return false
  if((f.from||f.to)&&!dates.some(d=>d&&(!f.from||d>=f.from)&&(!f.to||d<=f.to)))return false
  return true
}
export function sortProjects(rows,sort){
  const [key,dir]=sort.split(':')
  const cmp=new Intl.Collator('ar',{numeric:true})
  return [...rows].sort((a,b)=>{
    const x=a[key],y=b[key]
    if(x==null||x==='')return y==null||y===''?0:1
    if(y==null||y==='')return -1
    return (dir==='desc'?-1:1)*(['project','latest','report_date'].includes(key)?cmp.compare(x,y):Number(x)-Number(y))
  })
}
