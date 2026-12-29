import { fetchAll, supabase } from './serviceUtils'
import { userAdminService } from './userAdminService'
import { buildUserActivity } from '../lib/userActivity'

// The user-admin Edge Function verifies today's admin role before returning emails.
// Audit records are also protected independently by the existing Admin-only RLS.
export async function loadUserActivity() {
  const users = await userAdminService.users()
  const logs = await fetchAll((from,to) => supabase.from('audit_log')
    .select('id,occurred_at,user_id,action,entity_type,entity_id,details')
    .order('id',{ascending:false}).range(from,to))
  return buildUserActivity(logs, users)
}
