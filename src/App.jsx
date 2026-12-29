// STC Operations application routes
import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { isProjectEditorPath } from './lib/permissions'
import { useAuth } from './context/AuthContext'
import LoadingScreen from './components/LoadingScreen'
import PageErrorBoundary from './components/PageErrorBoundary'
import { loadRouteModule } from './lib/routeLoading'
// Login stays lightweight. The authenticated workspace is loaded as one module,
// so changing pages does not request an older deployment's route chunks.
const LoginPage = lazy(() => loadRouteModule(() => import('./pages/LoginPage')))
const lazyWorkspace = (name) => lazy(() => loadRouteModule(async () => {
  const workspace = await import('./pages/AuthenticatedPages')
  return { default: workspace[name] }
}))
const AppLayout = lazyWorkspace('AppLayout')
const DashboardPage = lazyWorkspace('DashboardPage')
const ProductivityPage = lazyWorkspace('ProductivityPage')
const NewSubmissionPage = lazyWorkspace('NewSubmissionPage')
const PeoplePage = lazyWorkspace('PeoplePage')
const AttendancePage = lazyWorkspace('AttendancePage')
const ProjectsPage = lazyWorkspace('ProjectsPage')
const SectionsPage = lazyWorkspace('SectionsPage')
const ComparisonPage = lazyWorkspace('ComparisonPage')
const AuditPage = lazyWorkspace('AuditPage')
const ExecutiveReportPage = lazyWorkspace('ExecutiveReportPage')
const QuarterReportPage = lazyWorkspace('QuarterReportPage')
const ProjectProgressPage = lazyWorkspace('ProjectProgressPage')
const NewProjectProgressPage = lazyWorkspace('NewProjectProgressPage')
const UsersAdminPage = lazyWorkspace('UsersAdminPage')
const UserActivityPage = lazyWorkspace('UserActivityPage')
const SystemUsagePage = lazyWorkspace('SystemUsagePage')
const ProjectProgressDetailsPage = lazyWorkspace('ProjectProgressDetailsPage')

function RequireAuth({ children }) {
  const { session, profile, loading, error, signOut } = useAuth()
  const location = useLocation()
  if (loading) return <LoadingScreen />
  if (!session) return <Navigate to="/login" replace />
  if (!profile || !['admin', 'data_entry', 'viewer', 'project_editor'].includes(profile.app_role)) {
    return (
      <div className="auth-fatal-screen">
        <div className="route-error-card">
          <h3>تعذر تحميل صلاحيات الحساب</h3>
          <p>{error || 'الحساب لا يملك صلاحية دخول. تواصل مع مدير النظام.'}</p>
          <button className="btn btn-primary" type="button" onClick={() => window.location.reload()}>إعادة المحاولة</button>
          <button className="btn btn-ghost" type="button" onClick={signOut}>تسجيل الخروج</button>
        </div>
      </div>
    )
  }
  if (profile.app_role === 'project_editor' && !isProjectEditorPath(location.pathname)) return <Navigate to="/project-progress" replace />
  return children
}

function RequireCreate({ children }) {
  const { permissions } = useAuth()
  return permissions.canCreateSubmission ? children : <Navigate to="/" replace />
}

function RequireProjectProgress({ children }) {
  const { permissions } = useAuth()
  return permissions.canManageProjectProgress ? children : <Navigate to="/" replace />
}

function RequireAdmin({ children }) {
  const { permissions } = useAuth()
  return permissions.isAdmin ? children : <Navigate to="/" replace />
}

export default function App() {
  const { session, loading } = useAuth()
  const location = useLocation()
  if (loading) return <LoadingScreen />

  return (
    <PageErrorBoundary resetKey={location.pathname}>
    <Suspense fallback={<LoadingScreen />}>
    <Routes>
      <Route path="/login" element={session ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/" element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route index element={<DashboardPage />} />
        <Route path="productivity" element={<ProductivityPage />} />
        <Route path="productivity/new" element={<RequireCreate><NewSubmissionPage /></RequireCreate>} />
        <Route path="people/engineer" element={<PeoplePage key="engineer" role="engineer" />} />
        <Route path="people/technician" element={<PeoplePage key="technician" role="technician" />} />
        <Route path="people/assistant" element={<PeoplePage key="assistant" role="assistant" />} />
        <Route path="people/worker" element={<PeoplePage key="worker" role="worker" />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="project-progress" element={<ProjectProgressPage />} />
        <Route path="project-progress/new" element={<RequireProjectProgress><NewProjectProgressPage /></RequireProjectProgress>} />
        <Route path="project-progress/:recordId" element={<ProjectProgressDetailsPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="sections" element={<SectionsPage />} />
        <Route path="comparison" element={<ComparisonPage />} />
        <Route path="report" element={<ExecutiveReportPage />} />
        <Route path="quarter" element={<QuarterReportPage />} />
        <Route path="audit" element={<RequireAdmin><AuditPage /></RequireAdmin>} />
        <Route path="admin/users" element={<RequireAdmin><UsersAdminPage /></RequireAdmin>} />
        <Route path="admin/user-activity" element={<RequireAdmin><UserActivityPage /></RequireAdmin>} />
        <Route path="admin/system-usage" element={<RequireAdmin><SystemUsagePage /></RequireAdmin>} />
      </Route>
      <Route path="*" element={<Navigate to={session ? '/' : '/login'} replace />} />
    </Routes>
    </Suspense>
    </PageErrorBoundary>
  )
}
