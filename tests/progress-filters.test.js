import test from 'node:test'
import assert from 'node:assert/strict'
import {indexProjects,matches,sortProjects} from '../src/lib/progressFilters.js'
const [r]=indexProjects([{project_id:'a',display_number:12,project:'إيفوري بلازا',review_marina_date:'2026-10-15',review_yahya_date:'2026-11-20',contract_value:125000,execution_percent:0,attachment_count:1,location:'العاصمة'}],[{id:'a',name:'اسم مرتبط'}])
test('names, digits and formatting',()=>{
 for(const search of ['ايفوري بلازا','إيفورىبلازا','اسم مرتبط','١٢٥٬٠٠٠','#١٢','٠٪','مارينا','15/10/2026'])assert.ok(matches(r,{search}),search)
 for(const search of ['#1','15/10/2025','12%','مارينا الجيزة'])assert.ok(!matches(r,{search}),search)
})
test('inclusive review dates, ranges and missing fields',()=>{
 assert.ok(matches(r,{when:'review_marina_date',from:'2026-10-15',to:'2026-10-15',max:'0',files:'yes',location:'العاصمه'}))
 assert.ok(!matches(r,{when:'latest',to:'2026-10-15'}))
 assert.ok(!matches(r,{from:'2026-10-16',to:'2026-11-19'}))
 assert.ok(!matches(r,{low:'125001'}))
 assert.ok(matches(r,{when:'review_abdelrahman_date',reviewed:'no'}))
 assert.equal(sortProjects([{execution_percent:null},r],'execution_percent:asc')[0],r)
})
test('reviewer selection requires a recorded review unless missing is requested',()=>{
 assert.ok(matches(r,{when:'review_marina_date'}))
 assert.ok(!matches(r,{when:'review_abdelrahman_date'}))
})

test('import date never counts as a review',()=>{
  const [row]=indexProjects([{report_date:'2026-10-26',review_marina_date:'2026-10-15'}])
  assert.equal(row.latest,'2026-10-15')
  assert.equal(matches(row,{search:'26/10/2026'}),false)
  assert.equal(matches(row,{search:'15/10/2026'}),true)
  assert.equal(matches(row,{from:'2026-10-26'}),false)
})
