import { checkedId, checkedText, checkedChoice, checkedEmail, checkedPassword, ACCOUNT_ROLES } from '../lib/validation'
import { supabase } from '../lib/supabase'

async function invokeUserAdmin(body) {
  const { data, error } = await supabase.functions.invoke('user-admin', { body })
  if (error) {
    let message = error.message || 'تعذر تنفيذ العملية'
    try {
      const payload = await error.context?.json()
      if (payload?.error) message = payload.error
    } catch {
      // Keep original Functions error.
    }
    throw new Error(message)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

export const userAdminService = {
  async users() {
    const data = await invokeUserAdmin({ action: 'list_users' })
    return data?.users || []
  },

  async createUser({ email, password, displayName, appRole }) {
    email = checkedEmail(email)
    checkedPassword(password)
    displayName = checkedText(displayName, 'الاسم الظاهر', { min: 2, max: 80 })
    checkedChoice(appRole, ACCOUNT_ROLES, 'الصلاحية')
    return invokeUserAdmin({
      action: 'create_user',
      email,
      password,
      display_name: displayName,
      app_role: appRole,
    })
  },

  async updateUserRole(userId, appRole) {
    checkedId(userId, 'معرف المستخدم')
    checkedChoice(appRole, ACCOUNT_ROLES, 'الصلاحية')
    return invokeUserAdmin({
      action: 'update_role',
      user_id: userId,
      app_role: appRole,
    })
  },

  async updateProjectProgressAccess(userId, enabled) {
    checkedId(userId, 'معرف المستخدم')
    if (typeof enabled !== 'boolean') throw new Error('صلاحية المتابعة غير صالحة')
    return invokeUserAdmin({ action: 'update_project_progress_access', user_id: userId, enabled })
  },

  async updateDisplayName(userId, displayName) {
    checkedId(userId, 'معرف المستخدم')
    displayName = checkedText(displayName, 'الاسم الظاهر', { required: true, min: 2, max: 80 })
    return invokeUserAdmin({
      action: 'update_display_name',
      user_id: userId,
      display_name: displayName,
    })
  },

  async updateUserPassword(userId, password) {
    checkedId(userId, 'معرف المستخدم')
    checkedPassword(password)
    return invokeUserAdmin({
      action: 'update_password',
      user_id: userId,
      password,
    })
  },

  async deleteUser(userId) {
    checkedId(userId, 'معرف المستخدم')
    return invokeUserAdmin({
      action: 'delete_user',
      user_id: userId,
    })
  },
}
