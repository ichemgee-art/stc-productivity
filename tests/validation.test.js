import test from 'node:test'
import assert from 'node:assert/strict'
import { checkedAmount, checkedDate, checkedText, checkedTeam, checkProductivity, checkProgressIdentity, checkProgressNumbers, checkProgressDetails, checkAttachments, checkedEmail, checkedPassword, restoreCachedValue, ATTACHMENT_MAX_BYTES, DB_AMOUNT_MAX } from '../src/lib/validation.js'

const firstId = '00000000-0000-4000-8000-000000000001'
const secondId = '00000000-0000-4000-8000-000000000002'
const team = { engineer: [firstId], technician: [secondId], assistant: [], worker: [] }

test('real calendar dates and business-date limits', () => {
  assert.equal(checkedDate('2024-02-29', 'التاريخ'), '2024-02-29')
  for (const bad of ['2026-02-29','2026-13-01','2026-12-32','not a date','0000-01-01']) assert.throws(() => checkedDate(bad, 'التاريخ'))
  assert.throws(() => checkedDate('2027-01-01', 'التاريخ', { latest: '2026-12-29' }))
  assert.equal(checkedDate('', 'التاريخ', { required: false }), '')
  assert.equal(checkedDate('2027-01-01', 'التاريخ', { latest: '2026-12-29', existing: '2027-01-01' }), '2027-01-01')
})

test('amounts reject blanks, overflow, invalid values and excess precision while preserving zero', () => {
  for (const bad of ['', '   ', null, 'NaN', Infinity, -1, '0x12', '1,000', '1.234', DB_AMOUNT_MAX + 10, true]) assert.throws(() => checkedAmount(bad, 'القيمة'))
  assert.equal(checkedAmount('0', 'القيمة'), 0)
  assert.equal(checkedAmount('123.45', 'القيمة'), 123.45)
  assert.equal(checkedAmount(DB_AMOUNT_MAX, 'القيمة'), DB_AMOUNT_MAX)
  assert.equal(checkedAmount('', 'القيمة', { optional: true }), null)
})

test('project names, notes and team membership cannot be malformed or duplicated', () => {
  assert.equal(checkedText(' مشروع ', 'المشروع', { required: true, max: 200 }), 'مشروع')
  assert.throws(() => checkedText('   ', 'المشروع', { required: true }))
  assert.throws(() => checkedText('x'.repeat(201), 'المشروع', { max: 200 }))
  assert.throws(() => checkedTeam({ ...team, worker: [firstId] }))
  assert.throws(() => checkedTeam({ ...team, worker: ['wrong'] }))
  assert.doesNotThrow(() => checkedTeam({ engineer: [], technician: [], assistant: [], worker: [] }))
  assert.doesNotThrow(() => checkProductivity({ work_date: '2026-12-29', project: 'مشروع جديد', section: 'الفواصل', meters: '0', note: '' }, team, '2026-12-29'))
  assert.throws(() => checkProductivity({ work_date: '2026-12-29', project: 'مشروع', section: 'الفواصل', meters: '10', note: 'x'.repeat(2001) }, team, '2026-12-29'))
})

test('project progress supports contracting, manual and linked modes and quantities over contract', () => {
  assert.doesNotThrow(() => checkProgressIdentity({ project_name: 'مشروع', project_category: 'contracting', location: '' }, 'manual'))
  assert.doesNotThrow(() => checkProgressIdentity({ project_id: firstId, project_category: 'active' }, 'linked'))
  assert.throws(() => checkProgressIdentity({ project_name: 'مشروع', project_category: 'wrong' }, 'manual'))
  assert.throws(() => checkProgressIdentity({ project_category: 'active' }, 'linked'))
  assert.doesNotThrow(() => checkProgressIdentity({ project_name: '', project_category: 'active' }, 'manual', true))
  assert.doesNotThrow(() => checkProgressNumbers({ contract_quantity: 100, manual_executed_quantity: 120 }, 'manual'))
  assert.throws(() => checkProgressNumbers({ contract_quantity: -1 }, 'manual'))
  assert.throws(() => checkProgressNumbers({ contract_value: 'not a number' }, 'manual'))
  assert.throws(() => checkProgressDetails({ review_yahya_date: '2026-12-30' }, { latest: '2026-12-29' }))
  assert.doesNotThrow(() => checkProgressDetails({ review_marina_date: '', notes: 'تحديث المشروع' }, { latest: '2026-12-29' }))
})

test('attachment size, count and names are checked without restricting file formats', () => {
  const file = { name: 'report.xlsx', size: ATTACHMENT_MAX_BYTES }
  assert.doesNotThrow(() => checkAttachments([file], 4))
  assert.doesNotThrow(() => checkAttachments([{ name: 'drawing.custom', size: 1 }]))
  assert.throws(() => checkAttachments([file], 5))
  assert.throws(() => checkAttachments([{ ...file, size: ATTACHMENT_MAX_BYTES + 1 }]))
  assert.throws(() => checkAttachments([{ ...file, size: 0 }]))
  assert.throws(() => checkAttachments([{ ...file, name: 'x'.repeat(256) }]))
})

test('accounts and cached drafts reject faulty inputs while preserving valid entries', () => {
  assert.equal(checkedEmail(' User@example.com '), 'user@example.com')
  assert.throws(() => checkedEmail('bad address'))
  assert.throws(() => checkedPassword('1234567'))
  assert.throws(() => checkedPassword('        '))
  assert.equal(checkedPassword('valid26##'), 'valid26##')
  assert.deepEqual(restoreCachedValue({ project: 'مشروع', note: null, meters: 12 }, { project: '', note: '', meters: '' }), { project: 'مشروع', note: '', meters: '12' })
  assert.deepEqual(restoreCachedValue(null, { engineer: [] }), { engineer: [] })
  assert.deepEqual(restoreCachedValue({ engineer: 'bad', technician: [firstId] }, { engineer: [], technician: [], assistant: [], worker: [] }), { engineer: [], technician: [firstId], assistant: [], worker: [] })
})
