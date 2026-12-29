import test from 'node:test'
import assert from 'node:assert/strict'
import { permissionsFor, isProjectEditorPath } from '../src/lib/permissions.js'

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

test('Only the specifically enabled User can manage project progress without other privileges',()=>{
  const special=permissionsFor('data_entry',true)
  assert.equal(special.canCreateSubmission,true)
  assert.equal(special.canManageProjectProgress,true)
  assert.equal(special.canDeleteProjectProgress,true)
  for(const key of ['canEditSubmission','canDeleteSubmission','canReviewSubmission','canManageUsers','canManageProjects','canManageAttendance','canViewAudit']) assert.equal(special[key],false,key)
  assert.equal(permissionsFor('viewer',true).canManageProjectProgress,false)
  assert.equal(permissionsFor('data_entry',false).canManageProjectProgress,false)
})


test('Project Editor can only save project follow-up and can never delete, even with the legacy extra flag', () => {
  for (const enabled of [false,true]) {
    const p = permissionsFor('project_editor',enabled)
    assert.equal(p.isProjectEditor,true)
    assert.equal(p.canManageProjectProgress,true)
    assert.equal(p.canDeleteProjectProgress,false)
    for(const key of ['canCreateSubmission','canEditSubmission','canDeleteSubmission','canReviewSubmission','canEditSubmissionNotes','canManagePeople','canManageAttendance','canManageProjects','canManageSections','canSetActiveCycle','canViewAudit','canManageUsers']) assert.equal(p[key],false,key)
  }
  for(const path of ['/project-progress','/project-progress/new','/project-progress/123']) assert.equal(isProjectEditorPath(path),true,path)
  for(const path of ['/','/productivity','/projects','/report','/people/engineer','/admin/users','/project-progress/123/other','/project-progress-other']) assert.equal(isProjectEditorPath(path),false,path)
})
