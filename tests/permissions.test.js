import test from 'node:test'
import assert from 'node:assert/strict'
import { permissionsFor } from '../src/lib/permissions.js'

test('Admin can manage all business data and accounts', () => {
  const permissions = permissionsFor('admin')
  assert.equal(permissions.isAdmin, true)
  for (const [name, value] of Object.entries(permissions)) {
    if (name.startsWith('can')) assert.equal(value, true, name)
  }
})
test('User may create productivity only, with no edit or management permissions', () => {
  const permissions = permissionsFor('data_entry')
  assert.equal(permissions.isUser, true)
  for (const [name, value] of Object.entries(permissions)) {
    if (name.startsWith('can')) assert.equal(value, name === 'canCreateSubmission', name)
  }
})
test('Viewer and unknown roles have no write or management permissions', () => {
  for (const role of ['viewer', undefined, null, 'unknown']) {
    const permissions = permissionsFor(role)
    assert.equal(permissions.isViewer, role === 'viewer')
    for (const [name, value] of Object.entries(permissions)) {
      if (name.startsWith('can')) assert.equal(value, false, name)
    }
  }
})
