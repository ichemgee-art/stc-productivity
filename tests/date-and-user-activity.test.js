import test from 'node:test'
import assert from 'node:assert/strict'
import { date, dateTime, weekdayName, cairoDateKey } from '../src/lib/format.js'
import { buildUserActivity, filterUserActivity, activityStats } from '../src/lib/userActivity.js'

test('business date displays correct weekday with no timezone shift',()=>{
  assert.equal(date('2026-12-24'),'الخميس 24/12/2026')
  assert.equal(weekdayName('2026-12-26'),'السبت')
  assert.equal(weekdayName('2026-12-27'),'الأحد')
  assert.equal(date('2026-02-30'),'—')
  assert.equal(date(null),'—')
})
test('timestamps use Cairo calendar even across UTC midnight',()=>{
  const value='2026-12-24T22:30:00Z'
  assert.equal(cairoDateKey(value),'2026-12-25')
  assert.equal(date(value),'الجمعة 25/12/2026')
  assert.match(dateTime(value),/^الجمعة 25\/12\/2026/)
})
test('activity uses immutable actor and original snapshot, merges only initial note and excludes unassigned legacy records',()=>{
  const at='2026-12-24T22:30:00Z'
  const actor_snapshot={user_id:'u',display_name:'Original name',email:'original@example.invalid',app_role:'data_entry'}
  const users=[{id:'u',display_name:'Current name',email:'current@example.invalid',app_role:'data_entry'},{id:'v',display_name:'Other user'}]
  const logs=[
    {id:1,entity_type:'submission',action:'create',entity_id:'s',user_id:'u',occurred_at:at,details:{actor_snapshot,after_full:{work_date:'2026-12-23',project_name_snapshot:'Project A',section_name_snapshot:'Sector',meters:42,engineer_names_snapshot:'Engineer A',total:100}}},
    {id:2,entity_type:'submission',action:'update_note',entity_id:'s',user_id:'u',occurred_at:at,details:{actor_snapshot,before:'',after:'Initial note'}},
    {id:3,entity_type:'submission',action:'update_note',entity_id:'s',user_id:'u',occurred_at:'2026-12-25T10:00:00Z',details:{actor_snapshot,before:'Initial note',after:'Later edit'}},
    {id:4,entity_type:'submission',action:'create',entity_id:'old',user_id:null,occurred_at:at,details:{meters:999}},
    {id:5,entity_type:'auth_session',action:'sign_in',entity_id:'v',user_id:'v',occurred_at:at,details:{}},
    {id:6,entity_type:'project_progress',action:'create',entity_id:'p',user_id:null,occurred_at:at,details:{actor_snapshot:{user_id:'removed',display_name:'Former member',email:'old@example.invalid'},after:{project_name:'Progress'}}},
  ]
  const model=buildUserActivity(logs,users)
  assert.equal(model.unassignedCreations,1)
  assert.equal(model.events.length,4)
  const entries=filterUserActivity(model.events,{account:'u',category:'entries',from:'2026-12-25',to:'2026-12-25'})
  assert.equal(entries.length,1)
  assert.equal(entries[0].actor.email,'original@example.invalid')
  assert.equal(entries[0].note,'Initial note')
  assert.equal(entries[0].workDate,'2026-12-23')
  assert.equal(entries[0].meters,42)
  assert.equal(activityStats(model.events).meters,42)
  assert.equal(activityStats(model.events).logins,1)
  assert.equal(model.accounts.find(account=>account.id==='removed').archived,true)
})
