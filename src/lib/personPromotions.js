export const promotionRoles = ['worker','assistant','technician','engineer']

export function roleHistoryMap(history = []) {
  const result = new Map()
  for (const event of history) {
    const list = result.get(event.person_id) || []
    list.push(event)
    result.set(event.person_id,list)
  }
  for (const list of result.values()) list.sort((a,b)=>a.effective_on.localeCompare(b.effective_on))
  return result
}

export function roleOnDate(person, workDate, history = []) {
  if (!person || !workDate || !history.length) return person?.role
  let role = history[0].old_role
  for (const item of history) {
    if (item.effective_on > workDate) break
    role = item.new_role
  }
  return role
}

export function rolePeriods(person, history = []) {
  if (!history.length) return [{role:person.role,start:null,endExclusive:null}]
  const periods = [{role:history[0].old_role,start:null,endExclusive:history[0].effective_on}]
  history.forEach((item,i)=>periods.push({role:item.new_role,start:item.effective_on,endExclusive:history[i+1]?.effective_on || null}))
  return periods
}

export function previousDay(value) {
  if (!value) return ''
  const d = new Date(value+'T00:00:00Z')
  d.setUTCDate(d.getUTCDate()-1)
  return d.toISOString().slice(0,10)
}

export function teamForWorkDate(team, people, workDate, history = []) {
  const map = roleHistoryMap(history)
  const personMap = new Map(people.map(p=>[p.id,p]))
  const result = {engineer:[],technician:[],assistant:[],worker:[]}
  const seen = new Set()
  for (const [role,ids] of Object.entries(team || {})) for (const id of ids || []) {
    if (seen.has(id)) continue
    seen.add(id)
    const next = roleOnDate(personMap.get(id),workDate,map.get(id)||[]) || role
    if (result[next]) result[next].push(id)
  }
  return result
}
