import { checkedId, checkedText } from '../lib/validation'
import { fetchAll, supabase, unwrap } from './serviceUtils'

export const systemService = {
  async profile(userId) {
    return unwrap(await supabase.from('profiles').select('display_name,app_role,can_manage_project_progress').eq('user_id', userId).single())
  },

  async availableCycles() {
    return unwrap(await supabase.from('v_available_cycles').select('*').order('cycle_start', { ascending: false })) || []
  },

  async businessToday() {
    return unwrap(await supabase.rpc('business_today'))
  },

  async activeCycleMonthKey() {
    return unwrap(await supabase.rpc('active_cycle_month_key'))
  },

  async cycleBounds(monthKey) {
    const data = unwrap(await supabase.rpc('cycle_bounds', { p_month_key: monthKey }))
    return Array.isArray(data) ? data[0] : data
  },

  async setActiveCycle(monthKey) {
    return unwrap(await supabase.rpc('set_active_cycle', { p_month_key: monthKey }))
  },

  async dashboard(monthKey) {
    return unwrap(await supabase.rpc('dashboard_data', { p_month_key: monthKey }))
  },

  async logAuthSessionEvent(action, userId) {
    if (!userId || !['sign_in', 'sign_out'].includes(action)) return null
    return unwrap(await supabase.from('audit_log').insert({
      user_id: userId,
      action,
      entity_type: 'auth_session',
      entity_id: userId,
      details: {},
    }))
  },

  async systemUsageSnapshot() {
    const data = unwrap(await supabase.rpc('admin_system_usage_snapshot'))
    return Array.isArray(data) ? data[0] : data
  },

  async upsertDevicePresence({ deviceId, deviceFingerprint, deviceLabel, deviceKind, platform, browser, model, currentPath }) {
    if (!deviceId) return null
    return unwrap(await supabase.rpc('touch_device_presence', {
      p_device_id: deviceId,
      p_device_fingerprint: deviceFingerprint || null,
      p_device_label: deviceLabel,
      p_device_kind: deviceKind,
      p_platform: platform,
      p_browser: browser,
      p_model: model || null,
      p_current_path: currentPath || '/',
    }))
  },

  async markDeviceOffline(deviceId) {
    if (!deviceId) return null
    return unwrap(await supabase.rpc('mark_device_offline', { p_device_id: deviceId }))
  },

  async activeDevices() {
    return unwrap(await supabase.rpc('admin_active_devices')) || []
  },

  async renameDevice(userId, deviceId, customName) {
    if (!userId || !deviceId) return null
    checkedId(userId, 'معرف المستخدم')
    const cleanName = checkedText(customName, 'اسم الجهاز', { max: 80 })
    return unwrap(await supabase.rpc('admin_rename_device', {
      p_user_id: userId,
      p_device_id: deviceId,
      p_custom_name: cleanName || null,
    }))
  },

  async auditEntries() {
    const [logs, profiles, submissions] = await Promise.all([
      fetchAll((from, to) => supabase
        .from('audit_log')
        .select('*')
        .order('id', { ascending: false })
        .range(from, to)),
      fetchAll((from, to) => supabase
        .from('profiles')
        .select('user_id,display_name,app_role')
        .order('user_id')
        .range(from, to)),
      fetchAll((from,to) => supabase.from('submissions')
        .select('id,work_date,project_name_snapshot,section_name_snapshot,submission_people(person_id,role)')
        .order('id').range(from,to)).catch(() => []),
    ])
    const profileMap = new Map(profiles.map((row) => [row.user_id, row]))
    const submissionMap = new Map(submissions.map((row) => [row.id,row]))
    return logs.map((row) => ({
      ...row,
      actor_name: profileMap.get(row.user_id)?.display_name || (row.user_id ? 'حساب غير معروف' : 'System'),
      actor_role: profileMap.get(row.user_id)?.app_role || null,
      current_submission_context: row.entity_type === 'submission' ? submissionMap.get(row.entity_id) || null : null,
    }))
  },

  async restoreAuditEvent(id) {
    return unwrap(await supabase.rpc('admin_restore_audit_event', { p_audit_id: Number(id) }))
  },

  async references() {
    const [people, sections, projects, rules, businessToday, roleHistory] = await Promise.all([
      fetchAll((from, to) => supabase.from('people').select('id,name,role,active').order('role').order('name').range(from, to)),
      fetchAll((from, to) => supabase.from('sections').select('id,name,price_per_meter,active').order('name').range(from, to)),
      fetchAll((from, to) => supabase.from('projects').select('id,name,active,created_at').order('name').range(from, to)),
      supabase.from('system_state').select('tech_share,assistant_share,worker_rate_per_meter').eq('id', 1).single(),
      supabase.rpc('business_today'),
      fetchAll((from,to)=>supabase.from('person_role_promotions').select('id,person_id,effective_on,old_role,new_role').order('id').range(from,to)),
    ])
    return {
      people,
      roleHistory,
      sections,
      projects,
      rules: unwrap(rules),
      businessToday: unwrap(businessToday),
    }
  },
}
