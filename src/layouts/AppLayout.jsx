import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3, ClipboardPlus, Database, FolderKanban, Gauge, LogOut, Menu,
  Settings2, ShieldCheck, UserRoundCog, Users, X, CalendarDays, Wrench, ArrowLeftRight, History, RefreshCw, FileText, CalendarRange,
  Moon, Sun, Home, MoreHorizontal, ClipboardList, UsersRound, ChevronDown, HardDrive,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useCycle } from '../context/CycleContext'
import { date, monthName, roleLabels } from '../lib/format'
import { appService } from '../services/appService'
import { useQueryClient } from '@tanstack/react-query'
import PageErrorBoundary from '../components/PageErrorBoundary'
import GlobalSearch from '../components/GlobalSearch'
import NotificationCenter from '../components/NotificationCenter'
import DevicePresenceTracker from '../components/DevicePresenceTracker'
import { useTheme } from '../context/ThemeContext'
import { readSessionCache, writeSessionCache } from '../lib/sessionCache'

const pageTitles = {
  '/': ['لوحة الإدارة', 'ملخص التشغيل والمشاريع والفريق في مكان واحد.'],
  '/productivity': ['الإنتاجية', 'كل عمليات الدورة مع البحث والمراجعة والإدارة.'],
  '/productivity/new': ['تسجيل إنتاجية', 'إضافة عملية جديدة وحساب الأنصبة تلقائيًا.'],
  '/attendance': ['الحضور والغياب', 'متابعة الحضور والغياب والملاحظات داخل الدورة.'],
  '/project-progress': ['متابعة المشاريع', 'الكميات المنفذة للمشاريع المرتبطة تشمل الإنتاجية وكميات ما قبل النظام.'],
  '/project-progress/new': ['تسجيل متابعة مشروع', 'تسجيل موقف المشروع والكميات والموقف المالي والملاحظات.'],
  '/projects': ['المشاريع', 'قائمة المشاريع واستخدامها داخل التشغيل.'],
  '/sections': ['القطاعات والأسعار', 'القطاعات وأسعار المتر الحالية والتاريخ التشغيلي.'],
  '/comparison': ['مقارنة الشهور', 'مقارنة شاملة بين دورتين من حيث التشغيل والحضور والأداء.'],
  '/report': ['التقرير التنفيذي', 'حصر تاريخي كامل لأي مشروع من أول عملية لآخر عملية.'],
  '/quarter': ['حساب الكوارتر', 'اختيار 3 دورات وتحليلها في Dashboard واحدة شاملة.'],
  '/audit': ['سجل التعديلات', 'كل التغييرات ومن نفذها مع إمكانية الاسترجاع الآمن.'],
  '/admin/user-activity': ['متابعة إدخالات المستخدمين', 'سجل الإنتاجية والنشاط الفعلي لكل حساب وتوقيت التسجيل بالقاهرة.'],
  '/admin/users': ['إدارة المستخدمين', 'إنشاء الحسابات وتغيير الصلاحيات وكلمات المرور بأمان.'],
  '/admin/system-usage': ['استهلاك النظام', 'متابعة مساحة قاعدة البيانات والتخزين وأرقام استخدام Supabase.'],
}

const peopleLabels = { engineer: 'المهندسين', technician: 'الفنيين', assistant: 'المساعدين', worker: 'العمال' }

export default function AppLayout() {
  const { profile, user, permissions, signOut } = useAuth()
  const { monthKey, selectedCycle, cycles, loading: cyclesLoading, error: cyclesError, selectCycle, refreshCycles } = useCycle()
  const queryClient = useQueryClient()
  const location = useLocation()
  const { isDark, toggleTheme } = useTheme()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [settingActive, setSettingActive] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const userMenuRef = useRef(null)

  useEffect(() => {
    if (!userMenuOpen) return undefined

    const handlePointerDown = (event) => {
      if (!userMenuRef.current?.contains(event.target)) setUserMenuOpen(false)
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setUserMenuOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [userMenuOpen])

  useEffect(() => {
    setUserMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const cacheKey = `scroll:${location.pathname}`
    const savedScroll = Number(readSessionCache(cacheKey, 0)) || 0
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: savedScroll, left: 0, behavior: 'auto' })
    })
    const saveScroll = () => writeSessionCache(cacheKey, window.scrollY || 0)

    window.addEventListener('beforeunload', saveScroll)
    return () => {
      window.cancelAnimationFrame(frame)
      saveScroll()
      window.removeEventListener('beforeunload', saveScroll)
    }
  }, [location.pathname])

  const meta = useMemo(() => {
    if (location.pathname.startsWith('/people/')) {
      const role = location.pathname.split('/').pop()
      return [peopleLabels[role] || 'الأفراد', 'الإنتاجية والحضور ومستحقات كل شخص في الدورة.']
    }
    if (location.pathname !== '/project-progress/new' && /^\/project-progress\/[^/]+$/.test(location.pathname)) {
      return ['ملف المشروع', 'عرض احترافي لبيانات متابعة المشروع والمرفقات المسجلة.']
    }
    return pageTitles[location.pathname] || ['STC Productivity', 'Engineering Operations System']
  }, [location.pathname])

  const setAsActive = async () => {
    if (!permissions.canSetActiveCycle || !monthKey) return
    setSettingActive(true)
    try {
      await appService.setActiveCycle(monthKey)
      await refreshCycles()
      await queryClient.invalidateQueries()
    } finally {
      setSettingActive(false)
    }
  }

  const refreshSystem = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      if (!permissions.isProjectEditor) await refreshCycles()
      await queryClient.invalidateQueries()
      await queryClient.refetchQueries({ type: 'active' })
    } finally {
      setRefreshing(false)
    }
  }

  const navGroups = permissions.isProjectEditor ? [{ label: 'المشاريع', items: [
    { to: '/project-progress', label: 'متابعة المشاريع', icon: ClipboardList, end: true },
    { to: '/project-progress/new', label: 'تسجيل مشروع', icon: ClipboardPlus, accent: true },
  ] }] : [
    {
      label: 'نظرة عامة',
      items: [
        { to: '/', label: 'لوحة الإدارة', icon: Gauge, end: true },
      ],
    },
    {
      label: 'التشغيل',
      items: [
        { to: '/productivity', label: 'الإنتاجية', icon: Database, end: true },
        ...(permissions.canCreateSubmission ? [{ to: '/productivity/new', label: 'تسجيل إنتاجية', icon: ClipboardPlus, accent: true }] : []),
        { to: '/project-progress', label: 'متابعة المشاريع', icon: ClipboardList, end: true },
        ...(permissions.canManageProjectProgress ? [{ to: '/project-progress/new', label: 'تسجيل متابعة', icon: ClipboardPlus }] : []),
        { to: '/attendance', label: 'الحضور والغياب', icon: CalendarDays },
      ],
    },
    {
      label: 'فريق العمل',
      items: [
        { to: '/people/engineer', label: 'المهندسين', icon: UserRoundCog },
        { to: '/people/technician', label: 'الفنيين', icon: Wrench },
        { to: '/people/assistant', label: 'المساعدين', icon: Users },
        { to: '/people/worker', label: 'العمال', icon: Users },
      ],
    },
    {
      label: 'التقارير والتحليل',
      items: [
        { to: '/comparison', label: 'مقارنة الشهور', icon: ArrowLeftRight },
        { to: '/quarter', label: 'حساب الكوارتر', icon: CalendarRange },
        { to: '/report', label: 'التقرير التنفيذي', icon: FileText },
      ],
    },
    {
      label: 'الإدارة والإعدادات',
      items: [
        { to: '/projects', label: 'المشاريع', icon: FolderKanban },
        { to: '/sections', label: 'القطاعات والأسعار', icon: Settings2 },
        ...(permissions.canViewAudit ? [{ to: '/audit', label: 'سجل التعديلات', icon: History }] : []),
        ...(permissions.canViewAudit ? [{ to: '/admin/user-activity', label: 'متابعة إدخالات المستخدمين', icon: ClipboardList }] : []),
        ...(permissions.canManageUsers ? [{ to: '/admin/users', label: 'إدارة المستخدمين', icon: UsersRound }] : []),
        ...(permissions.isAdmin ? [{ to: '/admin/system-usage', label: 'استهلاك النظام', icon: HardDrive }] : []),
      ],
    },
  ]

  const sidebar = (
    <>
      <div className="sidebar-brand">
        <img className="company-logo" src="/stc-logo-clean.png" alt="STC Specialized Trading & Construction" width="130" height="45" />
        <img className="sidebar-brand-logo" src="/productivity-logo.png" alt="STC Productivity" width="52" height="52" />
        <div className="sidebar-brand-copy" dir="ltr">
          <strong>STC Operations</strong>
          <small>PRODUCTIVITY</small>
        </div>
      </div>
      <nav className="sidebar-nav sidebar-nav-groups">
        {navGroups.map((group) => (
          <section className="sidebar-nav-group" key={group.label}>
            <div className="sidebar-section-label">{group.label}</div>
            <div className="sidebar-nav-group__items">
              {group.items.map(({ to, label, icon: Icon, end, accent }) => (
                <NavLink key={to} to={to} end={end} onClick={() => setMobileOpen(false)} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''} ${accent ? 'accent' : ''}`}>
                  {Icon ? <Icon size={18} /> : null}<span>{label}</span>
                </NavLink>
              ))}
            </div>
          </section>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="sidebar-role"><ShieldCheck size={17} /><div><strong>{roleLabels[profile?.app_role] || profile?.app_role}</strong><small>{permissions.isAdmin ? 'إدارة كاملة' : permissions.isUser ? (permissions.canManageProjectProgress ? 'إنتاجية + متابعة المشاريع' : 'إدخال إنتاجية فقط') : permissions.isProjectEditor ? 'تسجيل وتعديل متابعة المشاريع فقط' : 'قراءة فقط'}</small><span className="sidebar-creator-credit"><em>Designed & Developed by</em><b>Eng. Girgis Remon</b></span></div></div>
        <div className="sidebar-utility-actions">
          <button className="icon-btn" type="button" onClick={toggleTheme} title={isDark ? 'الوضع الفاتح' : 'الوضع الداكن'} aria-label={isDark ? 'الوضع الفاتح' : 'الوضع الداكن'}>
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className={`icon-btn system-refresh-btn ${refreshing ? 'is-refreshing' : ''}`} type="button" onClick={refreshSystem} disabled={refreshing} title="تحديث بيانات النظام" aria-label="تحديث بيانات النظام">
            <RefreshCw size={18} />
          </button>
          <button className="icon-btn" type="button" onClick={signOut} title="تسجيل الخروج" aria-label="تسجيل الخروج">
            <LogOut size={18} />
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div className="app-shell">
      <DevicePresenceTracker />
      <aside className="sidebar desktop-sidebar">{sidebar}</aside>
      {mobileOpen ? <div className="mobile-sidebar-backdrop" onClick={() => setMobileOpen(false)}><aside className="sidebar mobile-sidebar" onClick={(e) => e.stopPropagation()}><button className="mobile-close icon-btn" onClick={() => setMobileOpen(false)}><X size={18} /></button>{sidebar}</aside></div> : null}

      <div className="app-main">
        <header className="topbar">
          <button className="menu-btn icon-btn" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
          <div className="topbar-title"><h1>{meta[0]}</h1><p>{meta[1]}</p></div>
          <div className="topbar-actions">
            {permissions.canCreateSubmission ? <Link className="btn btn-primary top-entry-btn" to="/productivity/new"><ClipboardPlus size={16} /> إدخال إنتاجية</Link> : null}
            {permissions.isProjectEditor ? <Link className="btn btn-primary top-entry-btn" to="/project-progress/new"><ClipboardPlus size={16} /> تسجيل مشروع</Link> : null}
            {!permissions.isProjectEditor ? <div className="cycle-control">
              <BarChart3 size={17} />
              <div className="cycle-select-wrap">
                <small>الدورة المعروضة</small>
                <select disabled={cyclesLoading || !cycles.length} value={monthKey || ''} onChange={(e) => selectCycle(e.target.value)}>
                  {cycles.map((cycle) => <option key={cycle.month_key} value={cycle.month_key}>{monthName(cycle.month_key)} · {cycle.submission_count} عملية</option>)}
                </select>
              </div>
              {selectedCycle ? <span className="cycle-dates">{date(selectedCycle.cycle_start)} → {date(selectedCycle.cycle_end)}</span> : null}
              {selectedCycle?.is_active ? <span className="status-pill success">الحالية</span> : permissions.canSetActiveCycle ? <button className="btn btn-ghost btn-sm" disabled={settingActive} onClick={setAsActive}>{settingActive ? '...' : 'اعتماد'}</button> : null}
            </div> : null}
            {!permissions.isProjectEditor ? <div className="topbar-utility-actions">
              <GlobalSearch />
              <NotificationCenter />
            </div> : null}
            <div className={`user-menu ${userMenuOpen ? 'is-open' : ''}`} ref={userMenuRef}>
              <button
                className="user-chip user-menu-trigger"
                type="button"
                onClick={() => setUserMenuOpen((current) => !current)}
                aria-label="فتح قائمة الحساب والإعدادات"
                aria-expanded={userMenuOpen}
                title="الحساب والإعدادات"
              >
                <div className="user-avatar">{(profile?.display_name || user?.email || 'U').slice(0, 1).toUpperCase()}</div>
                <div className="user-chip__copy">
                  <strong>{profile?.display_name || 'مستخدم'}</strong>
                  <small>{roleLabels[profile?.app_role] || profile?.app_role} · إعدادات الحساب</small>
                </div>
                <span className="user-chip__menu-indicator" aria-hidden="true">
                  <ChevronDown size={16} />
                </span>
              </button>
              {userMenuOpen ? (
                <div className="user-menu__popover">
                  <div className="user-menu__identity">
                    <strong>{profile?.display_name || 'مستخدم'}</strong>
                    <span>{user?.email}</span>
                    <small>الحساب والإعدادات</small>
                  </div>
                  <button type="button" onClick={() => { toggleTheme(); setUserMenuOpen(false) }}>{isDark ? <Sun size={17} /> : <Moon size={17} />}<span>{isDark ? 'الوضع الفاتح' : 'الوضع الداكن'}</span></button>
                  <button type="button" onClick={async () => { await refreshSystem(); setUserMenuOpen(false) }} disabled={refreshing}><RefreshCw size={17} /><span>{refreshing ? 'جاري التحديث...' : 'تحديث البيانات'}</span></button>
                  <button className="danger" type="button" onClick={signOut}><LogOut size={17} /><span>تسجيل الخروج</span></button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main className="page-content">
          {!permissions.isProjectEditor && cyclesError ? <div className="page-error">{cyclesError.message || 'تعذر تحميل دورات النظام'}</div> : <PageErrorBoundary resetKey={location.pathname}><Outlet /></PageErrorBoundary>}
        </main>
      </div>
      {permissions.isProjectEditor ? <nav className="mobile-bottom-nav project-editor-bottom-nav" aria-label="تنقل متابعة المشاريع">
        <NavLink to="/project-progress" end className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'active' : ''}`}><ClipboardList size={20}/><span>متابعة المشاريع</span></NavLink>
        <NavLink to="/project-progress/new" className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'active' : ''}`}><ClipboardPlus size={20}/><span>تسجيل مشروع</span></NavLink>
      </nav> : <nav className="mobile-bottom-nav" aria-label="التنقل الرئيسي للموبايل">
        <NavLink to="/" end className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'active' : ''}`}>
          <Home size={20} /><span>الرئيسية</span>
        </NavLink>
        <NavLink to="/productivity" className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'active' : ''}`}>
          <Database size={20} /><span>البيانات</span>
        </NavLink>
        {permissions.canCreateSubmission ? (
          <NavLink to="/productivity/new" className={({ isActive }) => `mobile-bottom-nav__item mobile-bottom-nav__create ${isActive ? 'active' : ''}`}>
            <span className="mobile-bottom-nav__create-icon"><ClipboardPlus size={22} /></span>
            <span>إضافة</span>
          </NavLink>
        ) : (
          <NavLink to="/report" className={({ isActive }) => `mobile-bottom-nav__item mobile-bottom-nav__create ${isActive ? 'active' : ''}`}>
            <span className="mobile-bottom-nav__create-icon"><FileText size={22} /></span>
            <span>تقرير</span>
          </NavLink>
        )}
        <NavLink to="/attendance" className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'active' : ''}`}>
          <CalendarDays size={20} /><span>الحضور</span>
        </NavLink>
        <button className={`mobile-bottom-nav__item ${mobileOpen ? 'active' : ''}`} type="button" onClick={() => setMobileOpen(true)}>
          <MoreHorizontal size={20} /><span>المزيد</span>
        </button>
      </nav>}
    </div>
  )
}
