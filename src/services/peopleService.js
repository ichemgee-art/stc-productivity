import { checkedText, checkedId, checkedDate, checkedChoice, TEAM_ROLES } from '../lib/validation'
import { fetchAll, supabase, unwrap } from './serviceUtils'
import { roleHistoryMap, rolePeriods } from '../lib/personPromotions'

export const peopleService = {
  async cyclePersonOperations(start, end) {
    return fetchAll((from, to) => supabase
      .from('v_person_operations')
      .select('person_id,person_name,role,submission_id,work_date,project,meters,share_amount')
      .gte('work_date', start)
      .lte('work_date', end)
      .order('work_date', { ascending: true })
      .order('submission_id', { ascending: true })
      .order('person_id', { ascending: true })
      .range(from, to))
  },

  async historicalPersonOperations() {
    return fetchAll((from, to) => supabase
      .from('v_person_operations')
      .select('person_id,person_name,role,submission_id,work_date,project,meters,share_amount')
      .order('work_date', { ascending: false })
      .order('submission_id', { ascending: false })
      .order('person_id', { ascending: true })
      .range(from, to))
  },

  async personStats(monthKey, role) {
    return unwrap(await supabase.rpc('person_cycle_stats', { p_month_key: monthKey, p_role: role })) || []
  },

  async personNotes(role, start, end) {
    return fetchAll((from, to) => supabase
      .from('v_person_operations')
      .select('person_id,submission_id,work_date,project,note')
      .eq('role', role)
      .neq('note', '')
      .gte('work_date', start)
      .lte('work_date', end)
      .order('work_date', { ascending: false })
      .order('submission_id', { ascending: false })
      .range(from, to))
  },

  async people(role) {
    const [people, history] = await Promise.all([
      fetchAll((from,to)=>supabase.from('people').select('id,name,role,active').order('active',{ascending:false}).order('name').order('id').range(from,to)),
      fetchAll((from,to)=>supabase.from('person_role_promotions').select('id,person_id,effective_on,old_role,new_role,recorded_at').order('id').range(from,to)),
    ])
    const byPerson=roleHistoryMap(history)
    return people.flatMap(person=>{
      const events=byPerson.get(person.id)||[]
      const periods=rolePeriods(person,events)
      const period=periods.find(p=>p.role===role)
      if(!period) return []
      return [{...person,role,current_role:person.role,historical_role:person.role!==role,role_start:period.start,role_end_exclusive:period.endExclusive,role_history:events}]
    })
  },

  async previewPromotion({ personId, newRole, effectiveOn }) {
    checkedId(personId, 'معرف الموظف')
    checkedChoice(newRole, TEAM_ROLES, 'الدور الجديد')
    checkedDate(effectiveOn, 'تاريخ سريان الترقية')
    return unwrap(await supabase.rpc('person_promotion_preview',{p_person_id:personId,p_new_role:newRole,p_effective_on:effectiveOn}))
  },

  async applyPromotion({ personId, newRole, effectiveOn, token }) {
    checkedId(personId, 'معرف الموظف')
    checkedChoice(newRole, TEAM_ROLES, 'الدور الجديد')
    checkedDate(effectiveOn, 'تاريخ سريان الترقية')
    checkedText(token, 'معرف مراجعة الترقية', { required: true })
    return unwrap(await supabase.rpc('apply_person_promotion',{p_person_id:personId,p_new_role:newRole,p_effective_on:effectiveOn,p_preview_token:token}))
  },

  async savePerson({ id = null, name, role, active = true }) {
    checkedId(id, 'معرف الموظف', { optional: true })
    const clean = checkedText(name, 'الاسم', { required: true, max: 120 })
    checkedChoice(role, TEAM_ROLES, 'الدور')
    if (typeof active !== 'boolean') throw new Error('حالة الموظف غير صالحة')
    return unwrap(await supabase.rpc('admin_save_person', {
      p_id: id,
      p_name: clean,
      p_role: role,
      p_active: active,
    }))
  },

  async deletePerson(id) {
    checkedId(id, 'معرف الموظف')
    return unwrap(await supabase.rpc('admin_delete_person', { p_id: id }))
  },

  async personOperations(personId, start, end) {
    return fetchAll((from, to) => supabase
      .from('v_person_operations')
      .select('*')
      .eq('person_id', personId)
      .gte('work_date', start)
      .lte('work_date', end)
      .order('work_date', { ascending: false })
      .order('submission_id', { ascending: false })
      .range(from, to))
  },
}
