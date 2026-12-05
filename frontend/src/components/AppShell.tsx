import { useState, useEffect, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Home,
  FileText,
  FileBarChart2,
  Sparkles,
  Users,
  ShieldCheck,
  Search,
  Plug,
  Settings,
  SlidersHorizontal,
  User,
  HelpCircle,
  ChevronUp,
  LogOut,
  Menu,
  X,
  ArrowRight,
} from 'lucide-react'
import { useAuth } from '../context'
import workmeshLogo from '../assets/workmesh-logo.png'

export type NavTab =
  | 'workspace'
  | 'documents'
  | 'assistant'
  | 'reports'
  | 'connectors'
  | 'settings'
  | 'directory'
  | 'audit'

interface AppShellProps {
  currentTab: NavTab
  headerLeftSlot?: ReactNode
  children: ReactNode
}

interface QuickAction {
  label: string
  description: string
  to: string
  adminOnly?: boolean
}

const QUICK_ACTIONS: QuickAction[] = [
  { label: 'Workspace Dashboard', description: 'Overview, status & recent activity', to: '/' },
  { label: 'Ask AI Assistant', description: 'Query company docs & draft emails', to: '/assistant' },
  { label: 'Documents & Upload', description: 'Upload PDF, DOCX, or TXT knowledge files', to: '/documents' },
  { label: 'Generate Report', description: 'Create executive PDF or DOCX reports', to: '/reports' },
  { label: 'Connectors & Outbox', description: 'Email outbox & workspace webhook plugins', to: '/connectors' },
  { label: 'Settings & Memory', description: 'Manage AI saved memories & account', to: '/settings' },
  { label: 'Manage Employees', description: 'View directory & assign roles', to: '/admin/users', adminOnly: true },
  { label: 'Audit Logs', description: 'Inspect company security events', to: '/admin/audit-logs', adminOnly: true },
]

export function AppShell({ currentTab, headerLeftSlot, children }: AppShellProps) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN'

  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [mobileNavRendered, setMobileNavRendered] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)

  const openMobileNav = () => {
    setMobileNavRendered(true)
    window.requestAnimationFrame(() => setMobileNavOpen(true))
  }

  const closeMobileNav = () => {
    setMobileNavOpen(false)
  }

  useEffect(() => {
    if (!mobileNavOpen && mobileNavRendered) {
      const timer = window.setTimeout(() => setMobileNavRendered(false), 220)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [mobileNavOpen, mobileNavRendered])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      } else if (e.key === 'Escape') {
        setSearchOpen(false)
        setAccountMenuOpen(false)
        setHelpOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const userInitials =
    user?.firstName && user?.lastName
      ? `${user.firstName[0]}${user.lastName[0]}`.toUpperCase()
      : (user?.firstName?.[0] ?? 'U').toUpperCase()

  const formatRole = (role?: string) => {
    if (!role) return 'Employee'
    return role
      .toLowerCase()
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
  }

  const navItems: Array<{ id: NavTab; label: string; to: string; icon: typeof Home }> = [
    { id: 'workspace', label: 'Workspace', to: '/', icon: Home },
    { id: 'documents', label: 'Documents', to: '/documents', icon: FileText },
    { id: 'reports', label: 'Reports', to: '/reports', icon: FileBarChart2 },
    { id: 'assistant', label: 'AI Assistant', to: '/assistant', icon: Sparkles },
    { id: 'connectors', label: 'Connectors', to: '/connectors', icon: Plug },
  ]

  const filteredActions = QUICK_ACTIONS.filter(
    (item) =>
      (!item.adminOnly || isAdmin) &&
      (item.label.toLowerCase().includes(searchQuery.toLowerCase().trim()) ||
        item.description.toLowerCase().includes(searchQuery.toLowerCase().trim()))
  )

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-indigo-100/90">
      {/* Brand Header */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-100">
        <Link
          to="/"
          onClick={() => setMobileNavOpen(false)}
          className="flex items-center gap-2.5 group"
        >
          <img
            src={workmeshLogo}
            alt="WorkMesh"
            className="w-8 h-8 rounded-xl object-cover shadow-xs"
          />
          <span className="font-bold text-slate-900 text-base tracking-tight">WorkMesh</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Navigation */}
      <nav aria-label="Main navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon
          const active = currentTab === item.id
          return (
            <Link
              key={item.id}
              to={item.to}
              onClick={() => setMobileNavOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all duration-150 active:scale-[0.98] ${
                active
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
              <span>{item.label}</span>
            </Link>
          )
        })}

        {isAdmin && (
          <div className="pt-5 mt-5 border-t border-slate-100 space-y-1">
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Administration
            </p>
            <Link
              to="/admin/users"
              onClick={() => setMobileNavOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all duration-150 active:scale-[0.98] ${
                currentTab === 'directory'
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium'
              }`}
            >
              <Users
                className={`w-4 h-4 shrink-0 ${
                  currentTab === 'directory' ? 'text-indigo-600' : 'text-slate-400'
                }`}
              />
              <span>Manage Employees</span>
            </Link>
            <Link
              to="/admin/audit-logs"
              onClick={() => setMobileNavOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all duration-150 active:scale-[0.98] ${
                currentTab === 'audit'
                  ? 'bg-indigo-50 text-indigo-700 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium'
              }`}
            >
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  currentTab === 'audit' ? 'text-indigo-600' : 'text-slate-400'
                }`}
              />
              <span>Audit Logs</span>
            </Link>
          </div>
        )}
      </nav>

      {/* Footer: ChatGPT-style Account Trigger + Upward Popover Menu */}
      <div className="relative p-3 border-t border-slate-100">
        {accountMenuOpen && (
          <div
            className="fixed inset-0 z-40"
            onClick={() => setAccountMenuOpen(false)}
          />
        )}
        <div
          role="menu"
          aria-label="Account options"
          aria-hidden={!accountMenuOpen}
          className={`absolute bottom-full left-3 right-3 mb-2 z-50 rounded-2xl bg-white border border-slate-200 shadow-xl py-1.5 text-sm overflow-hidden origin-bottom transition-all duration-150 ease-out ${
            accountMenuOpen
              ? 'opacity-100 scale-100 translate-y-0 visible'
              : 'opacity-0 scale-95 translate-y-1 invisible pointer-events-none'
          }`}
        >
              <div className="px-3.5 py-2.5 flex items-center gap-2.5 border-b border-slate-100">
                <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center font-semibold text-xs shrink-0">
                  {userInitials}
                </div>
                <div className="min-w-0 text-left">
                  <p className="text-xs font-semibold text-slate-900 leading-tight truncate">
                    {user?.firstName} {user?.lastName}
                  </p>
                  <p className="text-[11px] text-slate-500 leading-tight truncate">
                    {formatRole(user?.role)}
                  </p>
                </div>
              </div>

              <div className="py-1">
                <Link
                  to="/settings?tab=personalization"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false)
                    setMobileNavOpen(false)
                  }}
                  className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                >
                  <SlidersHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Personalization</span>
                </Link>
                <Link
                  to="/settings?tab=profile"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false)
                    setMobileNavOpen(false)
                  }}
                  className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                >
                  <User className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Profile</span>
                </Link>
                <Link
                  to="/settings?tab=general"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false)
                    setMobileNavOpen(false)
                  }}
                  className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                >
                  <Settings className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Settings</span>
                </Link>
              </div>

              <div className="border-t border-slate-100 py-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false)
                    setHelpOpen(true)
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer text-left"
                >
                  <HelpCircle className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>Help</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false)
                    logout()
                  }}
                  aria-label="Sign out"
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer text-left"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Log out</span>
                </button>
              </div>
        </div>

        <button
          type="button"
          onClick={() => setAccountMenuOpen((prev) => !prev)}
          aria-expanded={accountMenuOpen}
          aria-label="Account menu"
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-slate-100/80 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center font-semibold text-xs shadow-2xs shrink-0"
              title={`${user?.firstName} ${user?.lastName}`}
            >
              {userInitials}
            </div>
            <div className="min-w-0 text-left">
              <p className="text-xs font-semibold text-slate-900 leading-tight truncate">
                {user?.firstName} {user?.lastName}
              </p>
              <p className="text-[11px] text-slate-500 leading-tight truncate">
                {formatRole(user?.role)}
              </p>
            </div>
          </div>
          <ChevronUp
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
              accountMenuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-dvh bg-[#f6f7fb] text-slate-900 flex font-sans overflow-x-clip">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer (mounted during open/close for smooth slide) */}
      {mobileNavRendered && (
        <div
          className={`fixed inset-0 z-50 lg:hidden flex transition-opacity duration-200 ease-out ${
            mobileNavOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs"
            onClick={closeMobileNav}
          />
          <aside
            className={`relative w-64 max-w-full h-full z-10 shadow-xl transition-transform duration-200 ease-out ${
              mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="h-16 bg-white/90 backdrop-blur-md border-b border-indigo-100/80 sticky top-0 z-30 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <button
              type="button"
              onClick={openMobileNav}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {headerLeftSlot}

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="w-full flex items-center justify-between gap-2 px-3 sm:px-3.5 py-2 rounded-full bg-[#f6f7fb] hover:bg-indigo-50/60 border border-slate-200/80 text-sm text-slate-500 transition-colors cursor-pointer min-w-0"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
                <span className="truncate sm:hidden">Search...</span>
                <span className="truncate hidden sm:inline">Search anything...</span>
              </span>
              <kbd className="hidden sm:inline-block text-[11px] font-medium text-slate-400 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                ⌘K
              </kbd>
            </button>
          </div>
        </header>

        {/* Page Content */}
        <div className="flex-1 flex flex-col">{children}</div>
      </div>

      {/* Global Command Search Modal (⌘/Ctrl + K) */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4 bg-slate-900/35 backdrop-blur-xs animate-wm-fade"
          onClick={() => setSearchOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Quick navigation search"
            className="w-full max-w-lg bg-white rounded-2xl border border-indigo-100 shadow-xl overflow-hidden animate-wm-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-100">
              <Search className="w-4 h-4 text-indigo-600 shrink-0" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Jump to workspace, documents, AI assistant, or reports..."
                className="w-full text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ESC
              </button>
            </div>
            <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {filteredActions.map((action) => (
                <li key={action.to}>
                  <button
                    type="button"
                    onClick={() => {
                      navigate(action.to)
                      setSearchOpen(false)
                      setSearchQuery('')
                    }}
                    className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-indigo-50/60 transition-colors cursor-pointer"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{action.label}</p>
                      <p className="text-xs text-slate-500">{action.description}</p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400" />
                  </button>
                </li>
              ))}
              {filteredActions.length === 0 && (
                <li className="px-4 py-6 text-center text-sm text-slate-500">
                  No matching destinations found.
                </li>
              )}
            </ul>
          </div>
        </div>
      )}

      {/* Help & Support Modal */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-slate-900/35 backdrop-blur-xs animate-wm-fade"
          onClick={() => setHelpOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Help and Support"
            className="w-full max-w-md bg-white rounded-2xl border border-indigo-100 shadow-xl p-6 space-y-4 animate-wm-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">WorkMesh Quick Guide</h2>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-2 text-sm text-slate-600">
              <li>
                <strong className="text-slate-900">⌘K / Ctrl+K:</strong> Open quick search anywhere.
              </li>
              <li>
                <strong className="text-slate-900">AI Assistant:</strong> Toggle Multi-Agent mode to route between policy Q&amp;A and email drafting.
              </li>
              <li>
                <strong className="text-slate-900">Reports:</strong> Generate grounded PDF &amp; DOCX summaries from your company documents.
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}
