export const permissionsFor = (appRole, progressAccess = false) => ({
  isAdmin: appRole === 'admin',
  isViewer: appRole === 'viewer',
  isUser: appRole === 'data_entry',
  isProjectEditor: appRole === 'project_editor',
  canCreateSubmission: appRole === 'admin' || appRole === 'data_entry',
  canEditSubmission: appRole === 'admin',
  canDeleteSubmission: appRole === 'admin',
  canReviewSubmission: appRole === 'admin',
  canEditSubmissionNotes: appRole === 'admin',
  canManagePeople: appRole === 'admin',
  canManageAttendance: appRole === 'admin',
  canManageProjects: appRole === 'admin',
  canManageSections: appRole === 'admin',
  canManageProjectProgress: appRole === 'admin' || appRole === 'project_editor' || (appRole === 'data_entry' && progressAccess === true),
  canDeleteProjectProgress: appRole === 'admin' || (appRole === 'data_entry' && progressAccess === true),
  canSetActiveCycle: appRole === 'admin',
  canViewAudit: appRole === 'admin',
  canManageUsers: appRole === 'admin',
})

// Project-only accounts can open only the follow-up list, registration, and record detail.
export const isProjectEditorPath = (path) => /^\/project-progress(?:\/[^/]+)?\/?$/.test(path)
